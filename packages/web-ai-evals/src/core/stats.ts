import type { ConfidenceInterval, Distribution, ExampleResult, RepeatStats } from './types.js';

export function quantile(sorted: ArrayLike<number>, q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Two-sided standard normal critical value z_{1 - alpha/2} for a confidence level in (0, 1). */
function zCritical(level: number): number {
  if (level === 0.95) return 1.959963984540054;
  if (level === 0.9) return 1.6448536269514722;
  if (level === 0.99) return 2.5758293035489004;
  // Abramowitz & Stegun 26.2.23 rational approximation for the upper tail p = (1 - level) / 2.
  const p = Math.min(0.5, Math.max(1e-12, (1 - level) / 2));
  const t = Math.sqrt(-2 * Math.log(p));
  return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t);
}

/**
 * Deterministic PRNG (mulberry32) used solely for reproducible bootstrap
 * resampling — never for security or cryptographic purposes.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Wilson score confidence interval for a binomial proportion `successes / n`.
 * Keeps accurate coverage near 0 and 1 (unlike Wald or percentile bootstrap).
 */
export function wilsonInterval(successes: number, n: number, level = 0.95): ConfidenceInterval | undefined {
  if (!Number.isFinite(n) || n < 2 || !Number.isFinite(successes)) return undefined;
  const p = Math.min(1, Math.max(0, successes / n));
  const z = zCritical(level);
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    low: p === 0 ? 0 : Math.max(0, center - half),
    high: p === 1 ? 1 : Math.min(1, center + half),
    level,
    method: 'wilson',
    n,
  };
}

export interface BootstrapOptions {
  level?: number;
  resamples?: number;
  seed?: number;
}

/** Deterministic percentile bootstrap confidence interval for the mean. */
export function bootstrapMeanCI(values: number[], options: BootstrapOptions = {}): ConfidenceInterval | undefined {
  const xs = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const n = xs.length;
  if (n < 2) return undefined;
  const level = options.level ?? 0.95;
  let min = xs[0];
  let max = xs[0];
  for (let i = 1; i < n; i++) {
    if (xs[i] < min) min = xs[i];
    if (xs[i] > max) max = xs[i];
  }
  if (min === max) return { low: min, high: max, level, method: 'bootstrap', n };
  const resamples = options.resamples ?? 2000;
  const rand = mulberry32(options.seed ?? 0x5f3759df);
  const means = new Float64Array(resamples);
  for (let b = 0; b < resamples; b++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += xs[Math.floor(rand() * n)];
    means[b] = sum / n;
  }
  means.sort();
  const alpha = (1 - level) / 2;
  return {
    low: quantile(means, alpha),
    high: quantile(means, 1 - alpha),
    level,
    method: 'bootstrap',
    n,
  };
}

/**
 * Distribution-free confidence interval for the median from order statistics
 * (exact Binomial(n, 0.5) tails for n <= 200, normal approximation above).
 * Returns undefined when n < 6, where even [min, max] cannot cover 95%.
 */
export function medianConfidenceInterval(sorted: ArrayLike<number>, level = 0.95): ConfidenceInterval | undefined {
  const n = sorted.length;
  if (n < 6) return undefined;
  const alpha = (1 - level) / 2;
  let lo: number;
  if (n <= 200) {
    // For 0-indexed [sorted[lo], sorted[n - 1 - lo]], each tail is P(Bin(n, 0.5) <= lo).
    // Find the largest lo in [0, floor((n - 1) / 2)] with P(X <= lo) <= alpha.
    let pmf = 2 ** -n;
    if (pmf > alpha) return undefined;
    let cdf = pmf;
    let k = 0;
    const limit = Math.floor((n - 1) / 2);
    while (k < limit) {
      const nextPmf = (pmf * (n - k)) / (k + 1);
      if (cdf + nextPmf > alpha) break;
      k++;
      pmf = nextPmf;
      cdf += pmf;
    }
    lo = k;
  } else {
    const z = zCritical(level);
    lo = Math.max(0, Math.floor(n / 2 - (z * Math.sqrt(n)) / 2) - 1);
  }
  const hi = n - 1 - lo;
  if (lo > hi) return undefined;
  return { low: sorted[lo], high: sorted[hi], level, method: 'order-stat', n };
}

/**
 * Per-example mean score for `metric` across repeats of attempted examples
 * (errors and timeouts count as 0; unavailable examples are excluded). Keys are
 * sorted by example id so downstream bootstrap intervals are order-independent.
 */
export function exampleScoreMeans(
  results: Pick<ExampleResult, 'exampleId' | 'status' | 'scores'>[],
  metric: string,
): Map<string, number> {
  const sums = new Map<string, { sum: number; n: number }>();
  for (const r of results) {
    if (r.status === 'unavailable') continue;
    const v = r.scores[metric];
    const score = typeof v === 'number' && Number.isFinite(v) ? v : 0;
    const cur = sums.get(r.exampleId);
    if (cur) {
      cur.sum += score;
      cur.n++;
    } else {
      sums.set(r.exampleId, { sum: score, n: 1 });
    }
  }
  const out = new Map<string, number>();
  for (const id of [...sums.keys()].sort()) {
    const { sum, n } = sums.get(id)!;
    out.set(id, sum / n);
  }
  return out;
}

/**
 * 95% confidence interval for a cell's mean score on `metric`, clustered by
 * `exampleId` so multiple repeats never cause pseudoreplication. Uses Wilson
 * when every example mean is strictly 0 or 1 (unless `binary: false` or
 * `metric === 'words'`), and a deterministic percentile bootstrap otherwise.
 * Returns undefined when no example succeeded or fewer than 2 were attempted.
 */
export function scoreConfidenceInterval(
  results: Pick<ExampleResult, 'exampleId' | 'status' | 'scores'>[],
  metric: string,
  options: BootstrapOptions & { binary?: boolean } = {},
): ConfidenceInterval | undefined {
  if (!results.some((r) => r.status === 'ok')) return undefined;
  const values = [...exampleScoreMeans(results, metric).values()];
  if (values.length < 2) return undefined;
  const isBinary = options.binary ?? (metric !== 'words' && values.every((v) => v === 0 || v === 1));
  if (isBinary) {
    const successes = values.reduce((a, b) => a + b, 0);
    return wilsonInterval(successes, values.length, options.level ?? 0.95);
  }
  return bootstrapMeanCI(values, options);
}

export interface PairedDiff {
  /** Mean of (after - before) across shared examples. */
  delta: number;
  /** Paired 95% bootstrap confidence interval of `delta` (when n >= 2). */
  ci?: ConfidenceInterval;
  /**
   * True when `ci` excludes 0 and n >= 6 (below n = 6, even an exact two-sided
   * sign test cannot reach p < 0.05).
   */
  significant?: boolean;
  n: number;
}

/** Paired difference (after − before) and its bootstrap CI over shared example ids. */
export function pairedDiffCI(
  before: Map<string, number>,
  after: Map<string, number>,
  options: BootstrapOptions = {},
): PairedDiff | undefined {
  const ids = [...before.keys()].filter((id) => after.has(id)).sort();
  if (!ids.length) return undefined;
  const diffs = ids.map((id) => after.get(id)! - before.get(id)!);
  const delta = mean(diffs);
  const ci = bootstrapMeanCI(diffs, options);
  const significant = ci && ids.length >= 6 ? ci.low > 0 || ci.high < 0 : undefined;
  return { delta, ci, significant, n: ids.length };
}

/** Sample standard deviation (Bessel-corrected, n - 1). Returns NaN when n < 2. */
export function stddev(values: number[]): number {
  if (values.length < 2) return NaN;
  const m = mean(values);
  const ss = values.reduce((a, v) => a + (v - m) ** 2, 0);
  return Math.sqrt(ss / (values.length - 1));
}

const normOutput = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Run-to-run variability across repeats when a cell ran with `repeats > 1`. */
export function computeRepeatStats(
  results: Pick<ExampleResult, 'exampleId' | 'repeat' | 'status' | 'output' | 'scores'>[],
  metrics: string[],
): RepeatStats | undefined {
  const attempted = results.filter((r) => r.status !== 'unavailable');
  const byRepeat = new Map<number, typeof attempted>();
  for (const r of attempted) {
    let list = byRepeat.get(r.repeat);
    if (!list) byRepeat.set(r.repeat, (list = []));
    list.push(r);
  }
  if (byRepeat.size < 2) return undefined;
  const scoreSd: Record<string, number> = {};
  for (const metric of metrics) {
    const repMeans = [...byRepeat.values()].map((rs) => mean(rs.map((r) => r.scores[metric] ?? 0)));
    const sd = stddev(repMeans);
    if (Number.isFinite(sd)) scoreSd[metric] = sd;
  }
  const byExample = new Map<string, typeof attempted>();
  for (const r of attempted) {
    let list = byExample.get(r.exampleId);
    if (!list) byExample.set(r.exampleId, (list = []));
    list.push(r);
  }
  let multi = 0;
  let same = 0;
  for (const rs of byExample.values()) {
    if (rs.length < 2) continue;
    multi++;
    if (rs.every((r) => r.status === 'ok')) {
      const first = normOutput(rs[0].output);
      if (rs.every((r) => normOutput(r.output) === first)) same++;
    }
  }
  return {
    repeats: byRepeat.size,
    scoreSd,
    ...(multi > 0 ? { outputAgreement: same / multi } : {}),
  };
}

export function distribution(values: Array<number | undefined>): Distribution | undefined {
  const xs = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length === 0) return undefined;
  const sum = xs.reduce((a, b) => a + b, 0);
  const p50Ci = medianConfidenceInterval(xs);
  return {
    n: xs.length,
    mean: sum / xs.length,
    p50: quantile(xs, 0.5),
    p90: quantile(xs, 0.9),
    p95: quantile(xs, 0.95),
    min: xs[0],
    max: xs[xs.length - 1],
    ...(p50Ci ? { p50Ci } : {}),
  };
}

/**
 * Decode throughput distribution over successful results. Suppresses the
 * distribution when only a small share of examples emitted a measurable
 * multi-token interval (e.g. a sentence-chunked translator with 2 chunks on
 * 6 of 200 inputs, or a 1-token classifier where 3 of 300 outputs spilled
 * onto a second token).
 */
export function tokensPerSecondDistribution(results: Pick<ExampleResult, 'timings'>[]): Distribution | undefined {
  const withTps = results.filter((r) => typeof r.timings.tokensPerSecond === 'number' && Number.isFinite(r.timings.tokensPerSecond));
  if (!withTps.length) return undefined;
  if (withTps.length < results.length * 0.25 || (withTps.length < 10 && withTps.length < results.length * 0.5)) {
    return undefined;
  }
  return distribution(withTps.map((r) => r.timings.tokensPerSecond));
}

export function mean(values: number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;
}
