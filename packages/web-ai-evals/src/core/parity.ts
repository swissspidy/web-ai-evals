import { exampleScoreMeans, pairedDiffCI } from './stats.js';
import type { CellResult, ConfidenceInterval, ExampleResult } from './types.js';

/**
 * Parity: how far a browser run of a model is from a reference run of the same
 * model, usually the same weights and dtype run natively. Quality of an
 * open-weight model can be measured outside the browser; what only the browser
 * run can show is whether the browser build (its kernels, precision, tokenizer
 * and chat template) keeps that quality.
 */
export interface ParityResult {
  /** Key of the compared cell. */
  key: string;
  /** Key of the reference cell. */
  reference: string;
  dataset: string;
  /** Primary metric of the suite. */
  metric: string;
  score?: number;
  referenceScore?: number;
  /** score - referenceScore. */
  delta?: number;
  /** Paired 95% bootstrap confidence interval of `delta` across shared examples. */
  deltaCi?: ConfidenceInterval;
  /** True when `deltaCi` excludes 0 (and at least 6 shared examples were compared). */
  significant?: boolean;
  /** Examples that succeeded on both sides (first repeat). */
  compared: number;
  /** Examples both cells attempted; `score` and `referenceScore` are means over these. */
  shared?: number;
  /** Share of compared examples with the same output (whitespace-normalized). */
  agreement?: number;
  /** Mean absolute per-example difference of the primary metric. */
  meanAbsDiff?: number;
  /** Examples that succeeded in the reference but failed in the compared cell. */
  failedOnlyHere: number;
  /** Shared examples the compared cell answered (status ok), whatever the reference did. */
  okHere?: number;
  flagged: boolean;
}

export interface ParityOptions {
  /** Absolute change of the primary metric that is flagged. Default 0.05. */
  threshold?: number;
  /**
   * Which run a cell came from, when the cells merge several runs. A cell's
   * reference is taken from its own run first.
   */
  runOf?: (cell: CellResult) => unknown;
}

const norm = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

/** Compare every cell whose backend has a `reference` with the reference backend's cell on the same dataset. */
export function computeParity(cells: CellResult[], options: ParityOptions = {}): ParityResult[] {
  const threshold = options.threshold ?? 0.05;
  const out: ParityResult[] = [];
  for (const cell of cells) {
    const refId = cell.backend.reference;
    if (!refId) continue;
    // Only the same dataset contents are comparable: an id alone could hide edited examples.
    const candidates = cells.filter(
      (c) => c !== cell && c.backend.id === refId && c.dataset.id === cell.dataset.id && c.dataset.sha256 === cell.dataset.sha256,
    );
    // When reports merge several runs: the reference from the same run, then from the same machine.
    const run = options.runOf?.(cell);
    const ref =
      (options.runOf ? candidates.find((c) => options.runOf!(c) === run) : undefined) ??
      candidates.find((c) => c.environment.hardware.cpuModel === cell.environment.hardware.cpuModel) ??
      candidates[0];
    if (!ref) continue;
    const metric = cell.scorers[0] ?? ref.scorers[0];
    const first = (c: CellResult) => new Map(c.results.filter((r) => r.repeat === 1).map((r) => [r.exampleId, r] as [string, ExampleResult]));
    const mine = first(cell);
    const theirs = first(ref);
    let compared = 0;
    let same = 0;
    let diffSum = 0;
    let diffN = 0;
    let failedOnlyHere = 0;
    // Scores are compared over the examples both cells attempted (averaged across repeats
    // per example), so runs with different limits or repeat counts still compare like with
    // like. As in summaries, a failed example scores 0.
    const mineMeans = exampleScoreMeans(cell.results, metric);
    const theirsMeans = exampleScoreMeans(ref.results, metric);
    const paired = pairedDiffCI(theirsMeans, mineMeans);
    if (!paired) continue;
    let mineSum = 0;
    let theirsSum = 0;
    let shared = 0;
    let okHere = 0;
    const okIds = new Set(cell.results.filter((r) => r.status === 'ok').map((r) => r.exampleId));
    for (const [id, rv] of theirsMeans) {
      const mv = mineMeans.get(id);
      if (mv === undefined) continue;
      shared++;
      if (okIds.has(id)) okHere++;
      mineSum += mv;
      theirsSum += rv;
    }
    if (!shared) continue;
    for (const [id, r] of theirs) {
      const m = mine.get(id);
      if (!m || r.status !== 'ok') continue;
      if (m.status !== 'ok') {
        failedOnlyHere++;
        continue;
      }
      compared++;
      if (norm(m.output) === norm(r.output)) same++;
      const a = m.scores[metric];
      const b = r.scores[metric];
      if (a !== undefined && b !== undefined) {
        diffSum += Math.abs(a - b);
        diffN++;
      }
    }
    const score = mineSum / shared;
    const referenceScore = theirsSum / shared;
    const delta = score - referenceScore;
    out.push({
      key: cell.key,
      reference: ref.key,
      dataset: cell.dataset.id,
      metric,
      score,
      referenceScore,
      delta,
      ...(paired.ci ? { deltaCi: paired.ci } : {}),
      ...(paired.significant !== undefined ? { significant: paired.significant } : {}),
      compared,
      shared,
      agreement: compared ? same / compared : undefined,
      meanAbsDiff: diffN ? diffSum / diffN : undefined,
      failedOnlyHere,
      okHere,
      flagged: (delta !== undefined && Math.abs(delta) >= threshold) || failedOnlyHere > 0,
    });
  }
  return out;
}
