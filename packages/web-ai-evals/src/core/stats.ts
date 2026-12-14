import type { Distribution, ExampleResult } from './types.js';

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function distribution(values: Array<number | undefined>): Distribution | undefined {
  const xs = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return undefined;
  const sum = xs.reduce((a, b) => a + b, 0);
  return {
    n: xs.length,
    mean: sum / xs.length,
    p50: quantile(xs, 0.5),
    p90: quantile(xs, 0.9),
    p95: quantile(xs, 0.95),
    min: xs[0],
    max: xs[xs.length - 1],
  };
}

/**
 * Decode throughput distribution over successful results. When every sample is
 * estimated from streamed text chunks (`tokensPerSecondBasis === 'chunks'`),
 * suppresses the distribution if only a tiny share of examples emitted a second
 * chunk (e.g. a sentence-chunked translator with 2 chunks on 6 of 200 inputs).
 */
export function tokensPerSecondDistribution(results: Pick<ExampleResult, 'timings'>[]): Distribution | undefined {
  const withTps = results.filter((r) => typeof r.timings.tokensPerSecond === 'number' && Number.isFinite(r.timings.tokensPerSecond));
  if (!withTps.length) return undefined;
  const chunkOnly = withTps.every((r) => r.timings.tokensPerSecondBasis === 'chunks');
  if (chunkOnly && (withTps.length < results.length * 0.25 || (withTps.length < 10 && withTps.length < results.length * 0.5))) {
    return undefined;
  }
  return distribution(withTps.map((r) => r.timings.tokensPerSecond));
}

export function mean(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
}
