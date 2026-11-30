import type { RunContext } from '../../backends/types.js';

export { errorMessage } from '../../backends/types.js';
export type { BackendAdapter, BackendRunResult, LoadContext, LoadedBackend, RunContext } from '../../backends/types.js';

/** Iterate a ReadableStream<string> of deltas. */
export async function pipeStream(stream: ReadableStream<string>, ctx: RunContext): Promise<string> {
  const reader = stream.getReader();
  let text = '';
  const onAbort = () => reader.cancel().catch(() => {});
  ctx.signal.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        text += value;
        ctx.onChunk(value);
      }
    }
  } finally {
    ctx.signal.removeEventListener('abort', onAbort);
  }
  return text;
}

/** Loose access to experimental globals whose typings drift between Chrome versions. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const g = globalThis as any;
