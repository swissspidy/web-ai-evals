import type { MemorySample, TaskRequest, TaskResponse } from '../core/index.js';
import { errorMessage, type LoadedBackend } from './types.js';

/**
 * Run one request against a loaded backend and time it. The in-page runtime
 * and the native runtime both use this, so browser and native numbers are
 * measured the same way: TTFT is the first non-empty streamed chunk, tokens/s
 * is the decode rate after it, and token counting happens after the timed region.
 */
export async function executeRequest(
  backend: LoadedBackend,
  request: TaskRequest,
  sampleMemory: () => MemorySample | undefined = () => undefined,
): Promise<TaskResponse> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  if (request.timeoutMs) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('example timed out', 'TimeoutError'));
    }, request.timeoutMs);
  }

  let first: number | undefined;
  let last: number | undefined;
  let chunks = 0;
  let streamed = '';
  const t0 = performance.now();
  try {
    const res = await backend.run(request, {
      signal: controller.signal,
      onChunk(delta) {
        if (!delta) return;
        const now = performance.now();
        if (first === undefined && delta.trim()) first = now;
        last = now;
        chunks++;
        streamed += delta;
      },
    });
    const end = performance.now();
    clearTimeout(timer);
    // Backends that stop on abort instead of rejecting (an interrupted generation, a cancelled
    // stream) resolve with whatever they had: that is a timeout, not a result.
    if (controller.signal.aborted) throw controller.signal.reason;
    const output = res.output ?? streamed;

    let outputTokens = res.outputTokens;
    let source = res.tokenCountSource;
    if (outputTokens === undefined && backend.countTokens && output) {
      outputTokens = await backend.countTokens(output);
      if (outputTokens !== undefined) source = 'tokenizer';
    }
    if (outputTokens === undefined && chunks > 0) {
      outputTokens = chunks;
      source = 'chunks';
    }
    const ttftMs = first !== undefined ? first - t0 : undefined;
    const decodeMs = first !== undefined && last !== undefined ? last - first : 0;
    const tokensPerSecond = outputTokens && outputTokens > 1 && chunks > 1 && decodeMs > 0 ? ((outputTokens - 1) / decodeMs) * 1000 : undefined;

    return {
      status: 'ok',
      output,
      timings: { ttftMs, totalMs: end - t0, outputTokens, inputTokens: res.inputTokens, tokensPerSecond, tokenCountSource: source, chunks },
      memory: sampleMemory(),
      extra: res.extra,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      status: timedOut ? 'timeout' : 'error',
      output: streamed || undefined,
      error: errorMessage(err),
      timings: { totalMs: performance.now() - t0, ttftMs: first !== undefined ? first - t0 : undefined, chunks },
      memory: sampleMemory(),
    };
  }
}
