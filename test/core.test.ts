import { describe, expect, it } from 'vitest';
import { DEFAULT_PROMPTS, distribution, extractJson, matchLabel, parseJsonl, renderPrompt, resolveInput, resolveTask, tokensPerSecondDistribution } from 'web-ai-evals';

describe('parseJsonl', () => {
  it('parses examples, skips blanks and comments, defaults ids', () => {
    const ex = parseJsonl('{"input":"a","expected":"x"}\n\n// note\n{"id":"b","input":{"text":"b"}}\n');
    expect(ex).toEqual([
      { id: '1', input: 'a', expected: 'x', meta: undefined },
      { id: 'b', input: { text: 'b' }, expected: undefined, meta: undefined },
    ]);
  });
  it('reports line numbers for bad lines and duplicate ids', () => {
    expect(() => parseJsonl('{"input":"a"}\n{oops', 'd.jsonl')).toThrow('d.jsonl:2');
    expect(() => parseJsonl('{"id":"x","input":"a"}\n{"id":"x","input":"b"}')).toThrow('duplicate id "x"');
    expect(() => parseJsonl('{"input":3}')).toThrow('"input" must be');
  });
});

describe('prompts', () => {
  it('fills task defaults and renders templates', () => {
    const task = { type: 'translate' as const, sourceLanguage: 'en', targetLanguage: 'de' };
    const input = resolveInput({ id: '1', input: 'Hello' }, task);
    expect(input).toEqual({ text: 'Hello', sourceLanguage: 'en', targetLanguage: 'de' });
    expect(renderPrompt(task, input)).toContain('from English to German');
    expect(renderPrompt({ type: 'generate', prompt: '{{text}} / {{unknown}}' }, input)).toBe('Hello / {{unknown}}');
  });
  it('stamps DEFAULT_PROMPTS into tasks without an explicit prompt', () => {
    const task = { type: 'decide' as const };
    expect(resolveTask(task)).toEqual({ type: 'decide', prompt: DEFAULT_PROMPTS.decide });
    expect(resolveTask({ type: 'decide', prompt: 'Custom: {{text}}' })).toEqual({ type: 'decide', prompt: 'Custom: {{text}}' });
  });
  it('matches labels in free-form answers', () => {
    const labels = ['positive', 'negative', 'neutral'];
    expect(matchLabel('Positive.', labels)).toBe('positive');
    expect(matchLabel('**negative**', labels)).toBe('negative');
    expect(matchLabel('The sentiment is neutral, not negative.', labels)).toBe('neutral');
    expect(matchLabel('no idea', labels)).toBeUndefined();
  });
  it('extracts JSON from fenced or chatty output', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJson('Sure! {"a": {"b": 2}} Hope this helps')).toBe('{"a": {"b": 2}}');
  });
});

describe('distribution', () => {
  it('computes percentiles ignoring undefined and NaN', () => {
    const d = distribution([1, 2, 3, 4, undefined, NaN, 5])!;
    expect(d.n).toBe(5);
    expect(d.p50).toBe(3);
    expect(d.min).toBe(1);
    expect(d.max).toBe(5);
    expect(d.mean).toBe(3);
    expect(distribution([])).toBeUndefined();
  });

  it('suppresses chunk-based tokens/s on tiny n while keeping full chunk coverage and token-based rates', () => {
    const single = () => ({ timings: { totalMs: 4 } });
    const chunked = (tps: number) => ({ timings: { totalMs: 6, tokensPerSecond: tps, tokensPerSecondBasis: 'chunks' as const } });
    const tokenized = (tps: number) => ({ timings: { totalMs: 6, tokensPerSecond: tps, tokensPerSecondBasis: 'tokens' as const } });

    // 6 chunk-based samples out of 200 (e.g. chrome-translator): suppressed.
    const sparseChunks = [...Array.from({ length: 6 }, () => chunked(427)), ...Array.from({ length: 194 }, single)];
    expect(tokensPerSecondDistribution(sparseChunks)).toBeUndefined();

    // 2 chunk-based samples out of 6: also suppressed.
    expect(tokensPerSecondDistribution([chunked(300), chunked(400), single(), single(), single(), single()])).toBeUndefined();

    // Full chunk coverage (e.g. WebLLM streaming one token per chunk): kept.
    const fullChunks = Array.from({ length: 60 }, () => chunked(80));
    expect(tokensPerSecondDistribution(fullChunks)?.p50).toBe(80);

    // Small dataset with 100% chunk coverage: kept.
    expect(tokensPerSecondDistribution([chunked(50), chunked(60), chunked(70)])?.p50).toBe(60);

    // Token-based samples are kept even when only a few examples exceed one token.
    const sparseTokens = [...Array.from({ length: 3 }, () => tokenized(55)), ...Array.from({ length: 297 }, single)];
    expect(tokensPerSecondDistribution(sparseTokens)?.p50).toBe(55);
  });
});
