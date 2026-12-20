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
  /** Text up to and including the first non-empty chunk (the TTFT chunk). */
  let firstText: string | undefined;
  let tokenEvents = 0;
  let firstToken: number | undefined;
  let lastToken: number | undefined;
  const t0 = performance.now();
  try {
    const res = await backend.run(request, {
      signal: controller.signal,
      onChunk(delta) {
        if (!delta) return;
        const now = performance.now();
        streamed += delta;
        if (first === undefined && delta.trim()) {
          first = now;
          firstText = streamed;
        }
        last = now;
        chunks++;
      },
      onToken() {
        const now = performance.now();
        firstToken ??= now;
        lastToken = now;
        tokenEvents++;
      },
    });
    const end = performance.now();
    clearTimeout(timer);
    // Backends that stop on abort instead of rejecting (an interrupted generation, a cancelled
    // stream) resolve with whatever they had: that is a timeout, not a result.
    if (controller.signal.aborted) throw controller.signal.reason;
    // Everything generated counts for timing (reasoning included, matching the streamed chunks
    // the decode interval is measured on); only the answer is returned and scored.
    const raw = res.output ?? streamed;
    const output = stripReasoning(raw);

    let outputTokens = res.outputTokens;
    let source = res.tokenCountSource;
    if (outputTokens === undefined && backend.countTokens && raw) {
      outputTokens = await backend.countTokens(raw);
      if (outputTokens !== undefined) source = 'tokenizer';
    }
    if (outputTokens === undefined && chunks > 0) {
      outputTokens = chunks;
      source = 'chunks';
    }
    const ttftMs = first !== undefined ? first - t0 : undefined;
    // Decode rate: count and interval from the same events, so tokens produced before the
    // first visible text (buffered by a streamer) aren't divided by a shorter interval.
    let tokensPerSecond: number | undefined;
    let tokensPerSecondBasis: 'tokens' | 'chunks' | undefined;
    if (tokenEvents > 1 && firstToken !== undefined && lastToken !== undefined && lastToken > firstToken) {
      tokensPerSecond = ((tokenEvents - 1) / (lastToken - firstToken)) * 1000;
      tokensPerSecondBasis = 'tokens';
    } else if (first !== undefined && last !== undefined && last > first && chunks > 1) {
      const decodeMs = last - first;
      const firstTokens = firstText && backend.countTokens ? await backend.countTokens(firstText) : undefined;
      // When the backend reported outputTokens itself (e.g. WebLLM, which counts EOS after the
      // last streamed chunk), re-tokenize the streamed text so both counts share one basis.
      const totalTokens =
        firstTokens === undefined
          ? undefined
          : source === 'tokenizer'
            ? outputTokens
            : backend.countTokens && (streamed || raw)
              ? await backend.countTokens(streamed || raw)
              : undefined;
      if (totalTokens !== undefined && firstTokens !== undefined && totalTokens > firstTokens) {
        tokensPerSecond = ((totalTokens - firstTokens) / decodeMs) * 1000;
        tokensPerSecondBasis = 'tokens';
      } else if (firstTokens === undefined && source !== 'reported') {
        // Backends that report token counts without a local tokenizer (e.g. cloud SSE APIs)
        // deliver buffered multi-token network frames, often in one read, so chunks/s is not
        // a meaningful decode rate.
        tokensPerSecond = ((chunks - 1) / decodeMs) * 1000;
        tokensPerSecondBasis = 'chunks';
      }
    }

    return {
      status: 'ok',
      output,
      timings: { ttftMs, totalMs: end - t0, outputTokens, inputTokens: res.inputTokens, tokensPerSecond, tokensPerSecondBasis, tokenCountSource: source, chunks },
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

/** Drop a leading reasoning block (`<think>…</think>` or Gemma 4 `<|channel>thought…<channel|>`). */
export function stripReasoning(output: string): string {
  return output
    .replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '')
    .replace(/^\s*<\|channel>thought\b[\s\S]*?<channel\|>\s*/, '');
}
