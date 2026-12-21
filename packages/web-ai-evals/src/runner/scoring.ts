import {
  computeRepeatStats,
  distribution,
  mean,
  resolveInput,
  scoreConfidenceInterval,
  tokensPerSecondDistribution,
  type CellSummary,
  type ConfidenceInterval,
  type Example,
  type ExampleResult,
  type TaskDefinition,
} from '../core/index.js';
import type { Scorer } from '../scorers/index.js';

/** Score results in place. Scorer exceptions are recorded, not thrown. */
export async function scoreResults(
  results: ExampleResult[],
  examples: Map<string, Example>,
  task: TaskDefinition,
  scorers: Scorer[],
): Promise<void> {
  for (const r of results) {
    r.scores = {};
    r.scoreDetails = undefined;
    if (r.status !== 'ok' || r.output === undefined) continue;
    const example = examples.get(r.exampleId);
    if (!example) continue;
    const input = resolveInput(example, task);
    for (const scorer of scorers) {
      try {
        const res = await scorer.score({ example, input, task, output: r.output, extra: r.extra });
        if (typeof res === 'number') r.scores[scorer.name] = res;
        else {
          r.scores[scorer.name] = res.score;
          if (res.detail !== undefined) (r.scoreDetails ??= {})[scorer.name] = res.detail;
        }
      } catch (err) {
        (r.scoreDetails ??= {})[scorer.name] = { error: (err as Error).message };
      }
    }
  }
}

/**
 * Summaries count failed examples (error/timeout) as 0 for every scorer, so a
 * backend cannot look better by failing hard examples. A cell that is entirely
 * unavailable has no scores.
 */
export function summarize(
  results: ExampleResult[],
  examples: Map<string, Example>,
  task: TaskDefinition,
  scorers: Scorer[],
): CellSummary {
  const count = (s: ExampleResult['status']) => results.filter((r) => r.status === s).length;
  const attempted = results.filter((r) => r.status !== 'unavailable');
  const scores: Record<string, number> = {};
  const scoreCIs: Record<string, ConfidenceInterval> = {};
  const aggregates: Record<string, number> = {};
  if (attempted.length) {
    // Group by repeat so dataset-level aggregates (macro F1, ECE, Brier, MAE) are
    // computed per full pass and then averaged across repeats without skewing counts.
    const repeatIds = [...new Set(attempted.map((r) => r.repeat))].sort((a, b) => a - b);
    for (const scorer of scorers) {
      const values = attempted.map((r) => r.scores[scorer.name] ?? 0);
      scores[scorer.name] = mean(values);
      const ci = scoreConfidenceInterval(attempted, scorer.name);
      if (ci) scoreCIs[scorer.name] = ci;
      if (scorer.aggregate) {
        const perKey = new Map<string, number[]>();
        for (const rep of repeatIds) {
          const items = attempted
            .filter((r) => r.repeat === rep)
            .flatMap((r) => {
              const example = examples.get(r.exampleId);
              if (!example) return [];
              return [{ example, input: resolveInput(example, task), output: r.status === 'ok' ? r.output : undefined, score: r.scores[scorer.name], extra: r.extra, task }];
            });
          try {
            for (const [k, v] of Object.entries(scorer.aggregate(items))) {
              if (!Number.isFinite(v)) continue;
              let list = perKey.get(k);
              if (!list) perKey.set(k, (list = []));
              list.push(v);
            }
          } catch {
            /* aggregate errors leave the aggregate out */
          }
        }
        for (const [k, vs] of perKey) aggregates[`${scorer.name}.${k}`] = mean(vs);
      }
    }
  }
  const repeatStats = computeRepeatStats(attempted, scorers.map((s) => s.name));
  const ok = results.filter((r) => r.status === 'ok');
  const warm = ok.filter((r) => r.phase === 'warm');
  return {
    total: results.length,
    ok: ok.length,
    errors: count('error'),
    timeouts: count('timeout'),
    unavailable: count('unavailable'),
    scores,
    ...(Object.keys(scoreCIs).length ? { scoreCIs } : {}),
    ...(repeatStats ? { repeatStats } : {}),
    aggregates,
    ttftMs: distribution(ok.map((r) => r.timings.ttftMs)),
    totalMs: distribution(ok.map((r) => r.timings.totalMs)),
    tokensPerSecond: tokensPerSecondDistribution(ok),
    warm: {
      ttftMs: distribution(warm.map((r) => r.timings.ttftMs)),
      totalMs: distribution(warm.map((r) => r.timings.totalMs)),
      tokensPerSecond: tokensPerSecondDistribution(warm),
    },
  };
}
