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
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { errorMessage } from '../backends/types.js';
import { hostInfo } from './host.js';
import { NATIVE_ADAPTERS } from './native-adapters.js';
import type { WorkerMessage, WorkerRequest } from './native-worker.js';
import type { EvalSession, LoadOptions, RunRequestOptions } from './session.js';

/**
 * Runtimes native backends can run in. The runtime is also the cell's browser id. "cloud"
 * runs cloud APIs from a Node.js worker, kept apart from the local native references.
 */
export type NativeRuntime = 'node' | 'bun' | 'cloud';
export const NATIVE_RUNTIMES: NativeRuntime[] = ['node', 'bun', 'cloud'];

/** Browser id of native Node.js cells (kept for compatibility; Bun cells use "bun"). */
export const NATIVE_ID = 'node';

export function isNative(spec: BackendSpec): boolean {
  return spec.runtime === 'node' || spec.runtime === 'bun' || spec.runtime === 'cloud';
}

/** Path of the worker script, next to this module in dist/. */
const WORKER = fileURLToPath(new URL('./native-worker.js', import.meta.url));

/** Extra time a request gets beyond its own timeout before the worker is killed. */
const GRACE_MS = 10_000;

/**
 * The executable for a runtime: this Node for 'node'; for 'bun', $WAE_BUN or
 * `bun` on the PATH. Undefined when Bun is not installed.
 */
export function runtimeExecutable(runtime: NativeRuntime): string | undefined {
  if (runtime === 'node' || runtime === 'cloud') return process.execPath;
  const candidate = process.env.WAE_BUN || 'bun';
  const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
  return probe.status === 0 ? candidate : undefined;
}

class WorkerGone extends Error {}

/**
 * Runs native backends in a child process (Node or Bun), one session per
 * runtime. Same interface as BrowserSession, so the runner treats native cells
 * like any other browser. Model construction and inference can't be cancelled
 * from JavaScript, so a load or request that overruns its timeout kills the
 * process; the session starts a new one and reloads the backend, the way a
 * browser session replaces a hung page.
 */
export class NativeSession implements EvalSession {
  readonly id: NativeRuntime;
  readonly alive = true;
  private child?: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { child: ChildProcess; resolve(v: unknown): void; reject(e: Error): void; onProgress?: (e: ProgressEvent) => void }>();
  private loaded?: { spec: BackendSpec; task: TaskDefinition; info: ModelInfo; timeoutMs?: number };
  private version?: string;

  constructor(
    private readonly log: (msg: string) => void = () => {},
    runtime: NativeRuntime = 'node',
  ) {
    this.id = runtime;
  }

  /** Start the worker process if it isn't running. */
  private async start(): Promise<ChildProcess> {
    if (this.child) return this.child;
    const exe = runtimeExecutable(this.id);
    if (!exe) throw new Error(`${this.id} is not installed (set WAE_BUN to its path)`);
    const child = spawn(exe, [WORKER], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], serialization: 'json' });
    this.child = child;
    child.on('message', (m: WorkerMessage) => {
      const p = this.pending.get(m.id);
      if (!p) return;
      if ('progress' in m) return p.onProgress?.(m.progress);
      this.pending.delete(m.id);
      if (m.ok) p.resolve(m.value);
      else p.reject(new Error(m.error));
    });
    // Only this worker's requests: a replacement worker may already have its own in flight.
    const fail = (reason: string) => {
      if (this.child === child) this.child = undefined;
      for (const [id, p] of this.pending) {
        if (p.child !== child) continue;
        this.pending.delete(id);
        p.reject(new WorkerGone(reason));
      }
    };
    child.on('exit', (code, signal) => fail(`${this.id} worker exited (${signal ?? `code ${code}`})`));
    // A failed spawn (e.g. EAGAIN) or IPC send emits 'error', and 'exit' may never follow.
    child.on('error', (err) => {
      fail(`${this.id} worker failed: ${errorMessage(err)}`);
      child.kill('SIGKILL');
    });
    const hello = (await this.send({ op: 'hello' }, 30_000)) as { version: string };
    this.version = hello.version;
    return child;
  }

  /** Kill the worker; everything it held is gone. */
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
        reject(new WorkerGone(`could not send to the ${this.id} worker: ${errorMessage(err)}`));
      };
      try {
        child.send({ ...msg, id } as WorkerRequest, (err) => err && failed(err));
      } catch (err) {
        failed(err);
      }
    });
  }

  async availability(spec: BackendSpec, task: TaskDefinition): Promise<AvailabilityReport> {
    if (!runtimeExecutable(this.id)) return { availability: 'unavailable', reason: `${this.id} is not installed (set WAE_BUN to its path)` };
    const adapter = NATIVE_ADAPTERS[spec.kind];
    if (!adapter) {
      return { availability: 'unavailable', reason: `${spec.kind} has no native runtime (native backends: ${Object.keys(NATIVE_ADAPTERS).join(', ')})` };
    }
    if (!adapter.tasks.includes(task.type)) return { availability: 'unavailable', reason: `${spec.kind} does not support task "${task.type}"` };
    // Checked in this process: availability only looks for the package and the model cache.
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
    this.log(`[${this.id}] loading ${spec.id} (availability: ${availabilityBefore.availability})`);
    try {
      await this.start();
      const info = (await this.send({ op: 'load', spec, task }, options.timeoutMs ?? 60 * 60_000, (e) => {
        options.onProgress?.(e);
        if (e.progress >= 1 && downloadEnd === undefined) downloadEnd = performance.now();
        const pct = Math.floor(e.progress * 100);
        if (pct >= lastLogged + 10) {
          lastLogged = pct;
          this.log(`[${this.id}] ${spec.id}: ${pct}%${e.totalBytes ? ` of ${(e.totalBytes / 1e6).toFixed(0)} MB` : ''}`);
        }
      })) as ModelInfo;
      const loadMs = performance.now() - t0;
      this.loaded = { spec, task, info, timeoutMs: options.timeoutMs };
      this.log(`[${this.id}] ${spec.id}: load ok in ${(loadMs / 1000).toFixed(1)} s`);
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
      // A timed-out load keeps running inside the worker: kill it so it can't overlap the next cell.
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
        // The worker enforces timeoutMs itself; the grace period catches inference that blocks it.
        last = (await this.send({ op: 'run', request: { ...request, timeoutMs } }, timeoutMs + GRACE_MS)) as TaskResponse;
      } catch (err) {
        const hung = err instanceof TimeoutError;
        last = {
          status: hung ? 'timeout' : 'error',
          error: hung ? `${this.id} worker did not respond for ${timeoutMs + GRACE_MS} ms` : errorMessage(err),
          timings: { totalMs: performance.now() - t0 },
        };
        this.log(`[${this.id}] ${request.exampleId}: ${last.error}; restarting the worker and reloading ${this.loaded?.spec.id}`);
        this.kill();
        await this.resetPage().catch((e) => this.log(`[${this.id}] reload failed: ${errorMessage(e)}`));
        if (!this.loaded) return { ...last, attempts: attempt };
      }
      if (last.status === 'ok' || last.status === 'unavailable') return { ...last, attempts: attempt };
      this.log(`[${this.id}] ${request.exampleId}: ${last.status} (${last.error ?? ''}), attempt ${attempt}/${retries + 1}`);
    }
    return { ...last!, attempts: retries + 1 };
  }

  async unload(): Promise<void> {
    const had = this.loaded;
    this.loaded = undefined;
    if (had && this.child) await this.send({ op: 'unload' }, 30_000).catch(() => this.kill());
  }

  /** Start from a fresh worker and reload the current backend. */
  async resetPage(): Promise<void> {
    const current = this.loaded;
    this.kill();
    this.loaded = undefined;
    if (current) {
      // Same load timeout as the original load, not the default.
      const report = await this.load(current.spec, current.task, { timeoutMs: current.timeoutMs });
      if (report.status !== 'ok') throw new Error(report.error ?? `reload ${report.status}`);
    }
  }

  async environment(spec: BackendSpec, model?: ModelInfo): Promise<Environment> {
    const host = hostInfo();
    return {
      // Cloud cells: the "browser" is the provider's API, called from Node.js.
      browser:
        this.id === 'cloud'
          ? { id: 'cloud', name: 'Cloud API', version: String(spec.options?.provider ?? 'unknown'), userAgent: `Node.js/${this.version ?? process.versions.node}`, headless: true }
          : {
              id: this.id,
              name: this.id === 'bun' ? 'Bun' : 'Node.js',
              version: this.version ?? (this.id === 'node' ? process.versions.node : 'unknown'),
              userAgent: `${this.id === 'bun' ? 'Bun' : 'Node.js'}/${this.version ?? ''}`,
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
        details: { ...model?.details, runtime: this.id },
      },
      flags: [],
    };
  }

  async close(): Promise<void> {
    await this.unload();
    this.kill();
  }
}

class TimeoutError extends Error {}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
