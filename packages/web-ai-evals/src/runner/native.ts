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
import { existsSync } from 'node:fs';
import path from 'node:path';
import { executeRequest } from '../backends/execute.js';
import { mockAdapter } from '../backends/mock.js';
import { createTransformersBackend, TRANSFORMERS_TASKS } from '../backends/transformers.js';
import { errorMessage, type BackendAdapter, type LoadedBackend } from '../backends/types.js';
import { hostInfo } from './host.js';
import type { EvalSession, LoadOptions, RunRequestOptions } from './session.js';

/** Browser id used for cells of native backends. */
export const NATIVE_ID = 'node';

export function isNative(spec: BackendSpec): boolean {
  return spec.runtime === 'node';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function importTransformers(): Promise<any> {
  return import('@huggingface/transformers');
}

/**
 * Transformers.js on ONNX Runtime for Node. Same pipeline code as the in-page
 * adapter, so a native run of the same model and dtype is a reference for what
 * the browser build should produce.
 */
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
    return { availability: cacheDir && existsSync(path.join(cacheDir, spec.model)) ? 'available' : 'downloadable' };
  },
  async load(spec, _task, ctx) {
    return createTransformersBackend(await importTransformers(), spec, ctx, { device: 'cpu' });
  },
};

const NATIVE_ADAPTERS: Partial<Record<BackendKind, BackendAdapter>> = {
  transformers: nativeTransformersAdapter,
  mock: mockAdapter,
};

const memory = () => {
  const m = process.memoryUsage();
  return { jsHeapUsedBytes: m.heapUsed, jsHeapTotalBytes: m.heapTotal };
};

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * Runs backends natively in the runner process. Same interface as
 * BrowserSession, so the runner treats native cells like any other browser.
 */
export class NativeSession implements EvalSession {
  readonly id = NATIVE_ID;
  readonly alive = true;
  private loaded?: { spec: BackendSpec; task: TaskDefinition; backend: LoadedBackend };
  /** A load that timed out but is still running; the next load waits for it so they don't overlap. */
  private lateLoad?: Promise<unknown>;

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
    if (this.lateLoad) {
      this.log(`[${NATIVE_ID}] waiting for an earlier load that timed out to finish`);
      try {
        await withTimeout(this.lateLoad, options.timeoutMs ?? 60 * 60_000, 'waiting for an earlier load');
      } catch {
        return { status: 'error', availabilityBefore, downloaded, error: 'an earlier native load that timed out is still running' };
      }
    }
    const controller = new AbortController();
    const t0 = performance.now();
    let downloadEnd: number | undefined;
    let lastLogged = -1;
    this.log(`[${NATIVE_ID}] loading ${spec.id} (availability: ${availabilityBefore.availability})`);
    const loading = NATIVE_ADAPTERS[spec.kind]!.load(spec, task, {
          signal: controller.signal,
          onProgress: (e) => {
            options.onProgress?.(e);
            if (e.progress >= 1 && downloadEnd === undefined) downloadEnd = performance.now();
            const pct = Math.floor(e.progress * 100);
            if (pct >= lastLogged + 10) {
              lastLogged = pct;
              this.log(`[${NATIVE_ID}] ${spec.id}: ${pct}%${e.totalBytes ? ` of ${(e.totalBytes / 1e6).toFixed(0)} MB` : ''}`);
            }
          },
        });
    try {
      const backend = await withTimeout(loading, options.timeoutMs ?? 60 * 60_000, 'load');
      const loadMs = performance.now() - t0;
      this.loaded = { spec, task, backend };
      this.log(`[${NATIVE_ID}] ${spec.id}: load ok in ${(loadMs / 1000).toFixed(1)} s`);
      return {
        status: 'ok',
        availabilityBefore,
        downloaded,
        loadMs,
        downloadMs: downloaded && downloadEnd !== undefined ? downloadEnd - t0 : undefined,
        model: backend.info,
      };
    } catch (err) {
      controller.abort();
      // Pipeline construction can't be cancelled: if it finishes after the timeout, free it.
      const late = loading
        .then((b) => b.dispose())
        .catch(() => {})
        .finally(() => {
          if (this.lateLoad === late) this.lateLoad = undefined;
        });
      this.lateLoad = late;
      const error = errorMessage(err);
      return { status: /timed out/.test(error) ? 'timeout' : 'error', availabilityBefore, downloaded, loadMs: performance.now() - t0, error };
    }
  }

  async run(request: TaskRequest, options: RunRequestOptions = {}): Promise<TaskResponse & { attempts: number }> {
    if (!this.loaded) return { status: 'error', error: 'no backend loaded', timings: { totalMs: 0 }, attempts: 1 };
    const retries = options.retries ?? 0;
    const timeoutMs = options.timeoutMs ?? request.timeoutMs ?? 120_000;
    let last: TaskResponse | undefined;
    for (let attempt = 1; attempt <= retries + 1; attempt++) {
      last = await executeRequest(this.loaded.backend, { ...request, timeoutMs }, memory);
      if (last.status === 'ok' || last.status === 'unavailable') return { ...last, attempts: attempt };
      this.log(`[${NATIVE_ID}] ${request.exampleId}: ${last.status} (${last.error ?? ''}), attempt ${attempt}/${retries + 1}`);
    }
    return { ...last!, attempts: retries + 1 };
  }

  async unload(): Promise<void> {
    const current = this.loaded;
    this.loaded = undefined;
    await current?.backend.dispose().catch(() => {});
  }

  /** Native backends have no page; a reset reloads the current backend. */
  async resetPage(): Promise<void> {
    const current = this.loaded;
    if (current) await this.load(current.spec, current.task);
  }

  async environment(spec: BackendSpec, model?: ModelInfo): Promise<Environment> {
    const host = hostInfo();
    return {
      browser: {
        id: NATIVE_ID,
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
