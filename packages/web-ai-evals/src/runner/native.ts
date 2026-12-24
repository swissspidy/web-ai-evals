import type {
  AvailabilityReport,
  BackendKind,
  BackendSpec,
  Environment,
  LoadReport,
  ModelInfo,
  TaskDefinition,
  TaskRequest,
  TaskResponse,
} from '../core/index.js';
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeRequest } from '../backends/execute.js';
import { mockAdapter } from '../backends/mock.js';
import { createTransformersBackend, effectiveTransformersOptions, TRANSFORMERS_TASKS } from '../backends/transformers.js';
import { errorMessage, type BackendAdapter, type LoadedBackend } from '../backends/types.js';
import { hostInfo } from './host.js';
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

/**
 * Runs native Node.js reference backends (Transformers.js on ONNX Runtime for Node
 * and the mock backend) in-process, implementing the same EvalSession interface as
 * BrowserSession.
 */
export class NativeSession implements EvalSession {
  readonly id = 'node';
  readonly alive = true;
  private loaded?: { spec: BackendSpec; task: TaskDefinition; backend: LoadedBackend; timeoutMs?: number };

  constructor(private readonly log: (msg: string) => void = () => {}) {}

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
    const adapter = NATIVE_ADAPTERS[spec.kind]!;
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? 60 * 60_000;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error(`load timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    const t0 = performance.now();
    let downloadEnd: number | undefined;
    let lastLogged = -1;
    this.log(`[node] loading ${spec.id} (availability: ${availabilityBefore.availability})`);
    try {
      const backend = await adapter.load(spec, task, {
        signal: controller.signal,
        onProgress: (e) => {
          options.onProgress?.(e);
          if (e.progress >= 1 && downloadEnd === undefined) downloadEnd = performance.now();
          const pct = Math.floor(e.progress * 100);
          if (pct >= lastLogged + 10) {
            lastLogged = pct;
            this.log(`[node] ${spec.id}: ${pct}%${e.totalBytes ? ` of ${(e.totalBytes / 1e6).toFixed(0)} MB` : ''}`);
          }
        },
      });
      if (timedOut) {
        await backend.dispose().catch(() => {});
        throw controller.signal.reason;
      }
      const loadMs = performance.now() - t0;
      this.loaded = { spec, task, backend, timeoutMs: options.timeoutMs };
      this.log(`[node] ${spec.id}: load ok in ${(loadMs / 1000).toFixed(1)} s`);
      return {
        status: 'ok',
        availabilityBefore,
        downloaded,
        loadMs,
        downloadMs: downloaded && downloadEnd !== undefined ? downloadEnd - t0 : undefined,
        model: backend.info,
      };
    } catch (err) {
      return { status: timedOut ? 'timeout' : 'error', availabilityBefore, downloaded, loadMs: performance.now() - t0, error: errorMessage(err) };
    } finally {
      clearTimeout(timer);
    }
  }

  async run(request: TaskRequest, options: RunRequestOptions = {}): Promise<TaskResponse & { attempts: number }> {
    if (!this.loaded) return { status: 'error', error: 'no backend loaded', timings: { totalMs: 0 }, attempts: 1 };
    const retries = options.retries ?? 0;
    const timeoutMs = options.timeoutMs ?? request.timeoutMs ?? 120_000;
    let last: TaskResponse | undefined;
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      last = await executeRequest(this.loaded.backend, { ...request, timeoutMs });
      if (last.status === 'ok' || last.status === 'unavailable') return { ...last, attempts: attempt };
      this.log(`[node] ${request.exampleId}: ${last.status} (${last.error ?? ''}), attempt ${attempt}/${retries + 1}`);
    }
    return { ...last!, attempts: retries + 1 };
  }

  async unload(): Promise<void> {
    const had = this.loaded;
    this.loaded = undefined;
    await had?.backend.dispose().catch(() => {});
  }

  async resetPage(): Promise<void> {
    const current = this.loaded;
    await this.unload();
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
  }
}
