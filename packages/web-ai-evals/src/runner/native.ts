import type {
  AvailabilityReport,
  BackendKind,
  BackendSpec,
  Environment,
  LoadReport,
  ModelInfo,
  ProgressEvent,
  TaskDefinition,
  TaskRequest,
  TaskResponse,
} from '../core/index.js';
import { fork, type ChildProcess } from 'node:child_process';
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mockAdapter } from '../backends/mock.js';
import { createTransformersBackend, effectiveTransformersOptions, TRANSFORMERS_TASKS } from '../backends/transformers.js';
import { errorMessage, type BackendAdapter } from '../backends/types.js';
import { hostInfo } from './host.js';
import type { WorkerMessage, WorkerRequest } from './native-worker.js';
import type { EvalSession, LoadOptions, RunRequestOptions } from './session.js';

export function isNative(spec: BackendSpec): boolean {
  return spec.runtime === 'node';
}

/**
 * Persistent cache for native Transformers.js models, outside `node_modules`
 * (pnpm nests `@huggingface/transformers` under peer-dependency versions, so
 * its default `.cache/` inside `node_modules` is lost on routine updates).
 */
export function defaultTransformersCacheDir(): string {
  return process.env.WAE_CACHE_DIR || path.join(os.homedir(), '.cache', 'web-ai-evals', 'transformers');
}

function hasCachedOnnx(modelDir: string, dtype: string | Record<string, string>): boolean {
  const suffix = typeof dtype === 'string' && dtype !== 'fp32' ? `_${dtype}.onnx` : '.onnx';
  for (const dir of [path.join(modelDir, 'onnx'), modelDir]) {
    try {
      if (readdirSync(dir).some((f) => f.endsWith(suffix))) return true;
    } catch {
      /* directory does not exist */
    }
  }
  return false;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function importTransformers(): Promise<any> {
  const t = await import('@huggingface/transformers');
  if (t.env) t.env.cacheDir = defaultTransformersCacheDir();
  return t;
}

const nativeTransformersAdapter: BackendAdapter = {
  kind: 'transformers',
  tasks: [...TRANSFORMERS_TASKS],
  async availability(spec) {
    if (!spec.model) return { availability: 'unavailable', reason: 'transformers backend needs a model id' };
    let t;
    try {
      t = await importTransformers();
    } catch (err) {
      return {
        availability: 'unavailable',
        reason: `native Transformers.js needs the @huggingface/transformers package in your project (${errorMessage(err).split('\n')[0]})`,
      };
    }
    const cacheDir = t.env?.cacheDir as string | undefined;
    const { dtype } = effectiveTransformersOptions(spec, { device: 'cpu' });
    return { availability: cacheDir && hasCachedOnnx(path.join(cacheDir, spec.model), dtype) ? 'available' : 'downloadable' };
  },
  async load(spec, _task, ctx) {
    return createTransformersBackend(await importTransformers(), spec, ctx, { device: 'cpu' });
  },
};

export const NATIVE_ADAPTERS: Partial<Record<BackendKind, BackendAdapter>> = {
  transformers: nativeTransformersAdapter,
  mock: mockAdapter,
};

const WORKER = fileURLToPath(new URL('./native-worker.js', import.meta.url));
/** Extra time a request gets beyond its own timeout before the worker is killed. */
const GRACE_MS = 10_000;

class WorkerGone extends Error {}
class TimeoutError extends Error {}
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * Runs native Node.js backends in a child process. Model construction and
 * non-abortable inference can't always be cancelled from JS, so a load or
 * request that overruns its timeout kills the child process and starts a fresh
 * one, the way BrowserSession replaces a hung page.
 */
export class NativeSession implements EvalSession {
  readonly id = 'node';
  readonly alive = true;
  private child?: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { child: ChildProcess; resolve(v: unknown): void; reject(e: Error): void; onProgress?: (e: ProgressEvent) => void }>();
  private loaded?: { spec: BackendSpec; task: TaskDefinition; info: ModelInfo; timeoutMs?: number };

  constructor(private readonly log: (msg: string) => void = () => {}) {}

  private start(): ChildProcess {
    if (this.child) return this.child;
    const child = fork(WORKER, [], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], serialization: 'json' });
    this.child = child;
    child.on('message', (m: WorkerMessage) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      if ('progress' in m) return p.onProgress?.(m.progress);
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.value);
      else p.reject(new Error(m.error));
    });
    const fail = (reason: string) => {
      if (this.child === child) this.child = undefined;
      for (const [id, p] of this.pending) {
        if (p.child !== child) continue;
        this.pending.delete(id);
        p.reject(new WorkerGone(reason));
      }
    };
    child.on('exit', (code, signal) => fail(`node worker exited (${signal ?? `code ${code}`})`));
    child.on('error', (err) => {
      fail(`node worker failed: ${errorMessage(err)}`);
      child.kill('SIGKILL');
    });
    return child;
  }

  private kill(): void {
    const child = this.child;
    this.child = undefined;
    child?.kill('SIGKILL');
  }

  private send(msg: DistributiveOmit<WorkerRequest, 'id'>, timeoutMs: number, onProgress?: (e: ProgressEvent) => void): Promise<unknown> {
    const child = this.child;
    if (!child) return Promise.reject(new WorkerGone('worker not running'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new TimeoutError(`${msg.op} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        child,
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
        onProgress,
      });
      const failed = (err: unknown) => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new WorkerGone(`could not send to the node worker: ${errorMessage(err)}`));
      };
      try {
        child.send({ ...msg, id } as WorkerRequest, (err) => err && failed(err));
      } catch (err) {
        failed(err);
      }
    });
  }

  async availability(spec: BackendSpec, task: TaskDefinition): Promise<AvailabilityReport> {
    const adapter = NATIVE_ADAPTERS[spec.kind];
    if (!adapter) {
      return { availability: 'unavailable', reason: `${spec.kind} has no native runtime (native backends: ${Object.keys(NATIVE_ADAPTERS).join(', ')})` };
    }
    if (!adapter.tasks.includes(task.type)) return { availability: 'unavailable', reason: `${spec.kind} does not support task "${task.type}"` };
    return adapter.availability(spec, task);
  }

  async load(spec: BackendSpec, task: TaskDefinition, options: LoadOptions = {}): Promise<LoadReport> {
    await this.unload();
    const availabilityBefore = await this.availability(spec, task);
    if (availabilityBefore.availability === 'unavailable') {
      return { status: 'unavailable', availabilityBefore, downloaded: false, error: availabilityBefore.reason };
    }
    const downloaded = availabilityBefore.availability !== 'available';
    const t0 = performance.now();
    let downloadEnd: number | undefined;
    let lastLogged = -1;
    this.log(`[node] loading ${spec.id} (availability: ${availabilityBefore.availability})`);
    try {
      this.start();
      const info = (await this.send({ op: 'load', spec, task }, options.timeoutMs ?? 60 * 60_000, (e) => {
        options.onProgress?.(e);
        if (e.progress >= 1 && downloadEnd === undefined) downloadEnd = performance.now();
        const pct = Math.floor(e.progress * 100);
        if (pct >= lastLogged + 10) {
          lastLogged = pct;
          this.log(`[node] ${spec.id}: ${pct}%${e.totalBytes ? ` of ${(e.totalBytes / 1e6).toFixed(0)} MB` : ''}`);
        }
      })) as ModelInfo;
      const loadMs = performance.now() - t0;
      this.loaded = { spec, task, info, timeoutMs: options.timeoutMs };
      this.log(`[node] ${spec.id}: load ok in ${(loadMs / 1000).toFixed(1)} s`);
      return {
        status: 'ok',
        availabilityBefore,
        downloaded,
        loadMs,
        downloadMs: downloaded && downloadEnd !== undefined ? downloadEnd - t0 : undefined,
        model: info,
      };
    } catch (err) {
      const timedOut = err instanceof TimeoutError;
      if (timedOut) this.kill();
      return { status: timedOut ? 'timeout' : 'error', availabilityBefore, downloaded, loadMs: performance.now() - t0, error: errorMessage(err) };
    }
  }

  async run(request: TaskRequest, options: RunRequestOptions = {}): Promise<TaskResponse & { attempts: number }> {
    if (!this.loaded) return { status: 'error', error: 'no backend loaded', timings: { totalMs: 0 }, attempts: 1 };
    const retries = options.retries ?? 0;
    const timeoutMs = options.timeoutMs ?? request.timeoutMs ?? 120_000;
    let last: TaskResponse | undefined;
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      const t0 = performance.now();
      try {
        last = (await this.send({ op: 'run', request: { ...request, timeoutMs } }, timeoutMs + GRACE_MS)) as TaskResponse;
      } catch (err) {
        const hung = err instanceof TimeoutError;
        last = {
          status: hung ? 'timeout' : 'error',
          error: hung ? `node worker did not respond for ${timeoutMs + GRACE_MS} ms` : errorMessage(err),
          timings: { totalMs: performance.now() - t0 },
        };
        this.log(`[node] ${request.exampleId}: ${last.error}; restarting the worker and reloading ${this.loaded?.spec.id}`);
        this.kill();
        await this.resetPage().catch((e) => this.log(`[node] reload failed: ${errorMessage(e)}`));
        if (!this.loaded) return { ...last, attempts: attempt };
      }
      if (last.status === 'ok' || last.status === 'unavailable') return { ...last, attempts: attempt };
      this.log(`[node] ${request.exampleId}: ${last.status} (${last.error ?? ''}), attempt ${attempt}/${retries + 1}`);
    }
    return { ...last!, attempts: retries + 1 };
  }

  async unload(): Promise<void> {
    const had = this.loaded;
    this.loaded = undefined;
    if (had && this.child) await this.send({ op: 'unload' }, 30_000).catch(() => this.kill());
  }

  async resetPage(): Promise<void> {
    const current = this.loaded;
    this.kill();
    this.loaded = undefined;
    if (current) {
      const report = await this.load(current.spec, current.task, { timeoutMs: current.timeoutMs });
      if (report.status !== 'ok') throw new Error(report.error ?? `reload ${report.status}`);
    }
  }

  async environment(spec: BackendSpec, model?: ModelInfo): Promise<Environment> {
    const host = hostInfo();
    return {
      browser: {
        id: 'node',
        name: 'Node.js',
        version: process.versions.node,
        userAgent: `Node.js/${process.versions.node}`,
        headless: true,
      },
      os: { platform: host.platform, release: host.release, arch: host.arch },
      hardware: { cpuModel: host.cpuModel, cores: host.cores, memoryBytes: host.memoryBytes },
      webgpu: false,
      crossOriginIsolated: false,
      backend: {
        kind: spec.kind,
        model: model?.model ?? spec.model,
        modelVersion: model?.modelVersion,
        dtype: model?.dtype ?? spec.dtype,
        device: model?.device ?? spec.device,
        details: { ...model?.details, runtime: 'node' },
      },
      flags: [],
    };
  }

  async close(): Promise<void> {
    await this.unload();
    this.kill();
  }
}
