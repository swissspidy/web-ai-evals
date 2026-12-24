import type { BackendSpec, ProgressEvent, TaskDefinition, TaskRequest } from '../core/index.js';
import { executeRequest } from '../backends/execute.js';
import { errorMessage, type LoadedBackend } from '../backends/types.js';
import { NATIVE_ADAPTERS } from './native.js';

/**
 * Node child process that runs one native backend. Model construction and
 * non-abortable inference (such as ONNX Runtime / zero-shot-classification)
 * cannot always be cancelled from JS, so NativeSession runs them here and
 * kills the process if a load or request overruns its timeout.
 */
export type WorkerRequest =
  | { id: number; op: 'load'; spec: BackendSpec; task: TaskDefinition }
  | { id: number; op: 'run'; request: TaskRequest }
  | { id: number; op: 'unload' };

export type WorkerMessage =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; error: string }
  | { id: number; progress: ProgressEvent };

const send = process.send?.bind(process);
if (!send) throw new Error('native-worker.js must run as a child process with an IPC channel');
const post = (m: WorkerMessage) => send(m);

let loaded: LoadedBackend | undefined;

async function handle(msg: WorkerRequest): Promise<unknown> {
  switch (msg.op) {
    case 'load': {
      await loaded?.dispose().catch(() => {});
      loaded = undefined;
      const adapter = NATIVE_ADAPTERS[msg.spec.kind];
      if (!adapter) throw new Error(`${msg.spec.kind} has no native runtime`);
      loaded = await adapter.load(msg.spec, msg.task, {
        signal: new AbortController().signal,
        onProgress: (progress) => post({ id: msg.id, progress }),
      });
      return loaded.info;
    }
    case 'run':
      if (!loaded) return { status: 'error', error: 'no backend loaded', timings: { totalMs: 0 } };
      return executeRequest(loaded, msg.request);
    case 'unload':
      await loaded?.dispose().catch(() => {});
      loaded = undefined;
      return null;
  }
}

process.on('message', (msg: WorkerRequest) => {
  handle(msg).then(
    (value) => post({ id: msg.id, ok: true, value }),
    (err) => post({ id: msg.id, ok: false, error: errorMessage(err) }),
  );
});
