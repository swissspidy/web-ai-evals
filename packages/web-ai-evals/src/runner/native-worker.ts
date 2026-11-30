import type { BackendSpec, TaskDefinition, TaskRequest } from '../core/index.js';
import { executeRequest } from '../backends/execute.js';
import { errorMessage, type LoadedBackend } from '../backends/types.js';
import { NATIVE_ADAPTERS } from './native-adapters.js';

/**
 * Child process that runs one native backend, under Node or Bun. Model
 * construction and inference can't be cancelled from JavaScript (ONNX Runtime
 * keeps going after an abort), so the session runs them here and kills the
 * whole process when a load or a request overruns its timeout. Messages go
 * over the IPC channel as JSON.
 */
export type WorkerRequest =
  | { id: number; op: 'hello' }
  | { id: number; op: 'load'; spec: BackendSpec; task: TaskDefinition }
  | { id: number; op: 'run'; request: TaskRequest }
  | { id: number; op: 'unload' };

export type WorkerMessage =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
  | { id: number; progress: import('../core/index.js').ProgressEvent };

const send = process.send?.bind(process);
if (!send) throw new Error('native-worker.js must run as a child process with an IPC channel');
const port = { postMessage: (m: WorkerMessage) => send(m) };

let loaded: LoadedBackend | undefined;

const memory = () => {
  const m = process.memoryUsage();
  return { jsHeapUsedBytes: m.heapUsed, jsHeapTotalBytes: m.heapTotal };
};

/** Which runtime this worker is, for the environment record. */
export function runtimeInfo(): { runtime: 'node' | 'bun'; version: string } {
  const bun = (process.versions as Record<string, string | undefined>).bun;
  return bun ? { runtime: 'bun', version: bun } : { runtime: 'node', version: process.versions.node };
}

async function handle(msg: WorkerRequest): Promise<unknown> {
  switch (msg.op) {
    case 'hello':
      return runtimeInfo();
    case 'load': {
      await loaded?.dispose().catch(() => {});
      loaded = undefined;
      const adapter = NATIVE_ADAPTERS[msg.spec.kind];
      if (!adapter) throw new Error(`${msg.spec.kind} has no native runtime`);
      loaded = await adapter.load(msg.spec, msg.task, {
        signal: new AbortController().signal,
        onProgress: (progress) => port.postMessage({ id: msg.id, progress } satisfies WorkerMessage),
      });
      return loaded.info;
    }
    case 'run':
      if (!loaded) return { status: 'error', error: 'no backend loaded', timings: { totalMs: 0 } };
      return executeRequest(loaded, msg.request, memory);
    case 'unload':
      await loaded?.dispose().catch(() => {});
      loaded = undefined;
      return null;
  }
}

process.on('message', (msg: WorkerRequest) => {
  handle(msg).then(
    (value) => port.postMessage({ id: msg.id, ok: true, value } satisfies WorkerMessage),
    (err) => port.postMessage({ id: msg.id, ok: false, error: errorMessage(err) } satisfies WorkerMessage),
  );
});
