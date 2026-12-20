import { parseDecisions, questionOptions, type DecisionQuestion } from '../core/index.js';
import type { AggregateItem, ScoreContext, Scorer } from './types.js';

/** The Decisions API's per-question result, as kept in `extra.decision`. */
interface DecisionResult {
  label: string;
  confidence?: number;
  probabilities?: Record<string, number>;
  /** Chrome 158 names the expected scale position `expectedScore`; the explainer calls it `score`. */
  expectedScore?: number;
  score?: number;
}

function structured(extra: Record<string, unknown> | undefined): Record<string, DecisionResult> | undefined {
  const d = extra?.decision;
  return d && typeof d === 'object' ? (d as Record<string, DecisionResult>) : undefined;
}

function answersOf(output: string | undefined, extra: Record<string, unknown> | undefined, questions: DecisionQuestion[]): Record<string, string> {
  const d = structured(extra);
  if (d) {
    const out: Record<string, string> = {};
    for (const q of questions) if (d[q.id]?.label !== undefined) out[q.id] = String(d[q.id].label);
    return out;
  }
  return parseDecisions(output, questions);
}

const norm = (v: unknown) => String(v).trim().toLowerCase();

/** Position of an option on a score question's scale. */
function position(q: DecisionQuestion, label: string): number | undefined {
  const i = questionOptions(q).findIndex((o) => norm(o) === norm(label));
  return i === -1 ? undefined : i;
}

/**
 * Scores `decide` tasks: the share of an example's questions answered with the
 * expected label (missing or invalid answers count as wrong). Works for the
 * Decisions API's structured result and for JSON written by generative models.
 *
 * Aggregates:
 * - `<id>.accuracy` per question;
 * - `<id>.mae` for score questions: mean distance on the scale, using the
 *   Decisions API's expected score where available;
 * - with Decisions API probabilities: `brier` (mean multi-class Brier score,
 *   lower is better), `ece` (expected calibration error of the confidence in
 *   the chosen label, 10 bins) and `confidence` (mean confidence).
 */
export function decisions(opts: { name?: string } = {}): Scorer {
  const name = opts.name ?? 'decisions';
  const questionsOf = (ctx: { task: { questions?: DecisionQuestion[] } }) => ctx.task.questions ?? [];
  return {
    name,
    score(ctx: ScoreContext) {
      const questions = questionsOf(ctx);
      const expected = (ctx.example.expected ?? {}) as Record<string, unknown>;
      const answers = answersOf(ctx.output, ctx.extra, questions);
      const graded = questions.filter((q) => expected[q.id] !== undefined);
      if (!graded.length) return { score: 0, detail: { answers, note: 'no expected answers' } };
      const correct = graded.filter((q) => answers[q.id] !== undefined && norm(answers[q.id]) === norm(expected[q.id])).length;
      return { score: correct / graded.length, detail: { answers } };
    },
    aggregate(items: AggregateItem[]) {
      return aggregateDecisions(items, items[0]?.task?.questions ?? []);
    },
  };
}

/** Confidence in the chosen label of one question of one example, and whether that label was right. */
export interface ConfidencePoint {
  confidence: number;
  correct: boolean;
}

/** One bin of a reliability diagram: answers whose confidence is in (lo, hi]. */
export interface CalibrationBin {
  lo: number;
  hi: number;
  /** Answers in the bin. */
  n: number;
  /** Share of those answers that were right (undefined when the bin is empty). */
  accuracy?: number;
  /** Mean confidence of those answers (undefined when the bin is empty). */
  confidence?: number;
}

type ConfidenceItem = Pick<AggregateItem, 'example' | 'output' | 'extra'>;

/**
 * The (confidence, correct) pairs behind `ece` and the reliability chart: one per
 * graded question of every example with Decisions API probabilities.
 */
export function decisionConfidences(items: ConfidenceItem[], questions: DecisionQuestion[]): ConfidencePoint[] {
  const out: ConfidencePoint[] = [];
  for (const q of questions) {
    for (const item of items) {
      const expected = (item.example.expected ?? {}) as Record<string, unknown>;
      if (expected[q.id] === undefined) continue;
      const d = structured(item.extra)?.[q.id];
      if (!d?.probabilities) continue;
      const c = d.probabilities[d.label] ?? d.confidence;
      if (c === undefined) continue;
      const answer = answersOf(item.output, item.extra, [q])[q.id];
      out.push({ confidence: c, correct: answer !== undefined && norm(answer) === norm(expected[q.id]) });
    }
  }
  return out;
}

/** Equal-width confidence bins (0, 0.1], (0.1, 0.2], ... (0.9, 1]; empty bins are kept. */
export function calibrationBins(points: ConfidencePoint[], bins = 10): CalibrationBin[] {
  return Array.from({ length: bins }, (_, b) => {
    const lo = b / bins;
    const hi = (b + 1) / bins;
    const inBin = points.filter((x) => (b === 0 ? x.confidence >= lo : x.confidence > lo) && x.confidence <= hi + (b === bins - 1 ? 1e-9 : 0));
    if (!inBin.length) return { lo, hi, n: 0 };
    return {
      lo,
      hi,
      n: inBin.length,
      accuracy: inBin.filter((x) => x.correct).length / inBin.length,
      confidence: inBin.reduce((s, x) => s + x.confidence, 0) / inBin.length,
    };
  });
}

/** Expected calibration error: the count-weighted mean gap between accuracy and confidence per bin. */
export function expectedCalibrationError(bins: CalibrationBin[]): number {
  const total = bins.reduce((s, b) => s + b.n, 0);
  return bins.reduce((s, b) => (b.n ? s + (b.n / total) * Math.abs(b.accuracy! - b.confidence!) : s), 0);
}

/** Exposed for tests and custom scorers; `decisions()` calls it with the task's questions. */
export function aggregateDecisions(items: AggregateItem[], questions: DecisionQuestion[]): Record<string, number> {
  const out: Record<string, number> = {};
  let brierSum = 0;
  let brierN = 0;
  for (const q of questions) {
    let n = 0;
    let ok = 0;
    let maeSum = 0;
    let maeN = 0;
    for (const item of items) {
      const expected = (item.example.expected ?? {}) as Record<string, unknown>;
      if (expected[q.id] === undefined) continue;
      n++;
      const d = structured(item.extra)?.[q.id];
      const answer = answersOf(item.output, item.extra, [q])[q.id];
      const right = answer !== undefined && norm(answer) === norm(expected[q.id]);
      if (right) ok++;
      if (q.type === 'score') {
        const gold = position(q, String(expected[q.id]));
        const predicted = d?.expectedScore ?? d?.score ?? (answer !== undefined ? position(q, answer) : undefined);
        if (gold !== undefined && predicted !== undefined) {
          maeSum += Math.abs(predicted - gold);
          maeN++;
        }
      }
      if (d?.probabilities) {
        const options = questionOptions(q);
        brierSum += options.reduce((s, o) => s + ((d.probabilities![o] ?? 0) - (norm(o) === norm(expected[q.id]) ? 1 : 0)) ** 2, 0);
        brierN++;
      }
    }
    if (n) out[`${q.id}.accuracy`] = ok / n;
    if (maeN) out[`${q.id}.mae`] = maeSum / maeN;
  }
  if (brierN) out.brier = brierSum / brierN;
  const conf = decisionConfidences(items, questions);
  if (conf.length) {
    out.confidence = conf.reduce((s, x) => s + x.confidence, 0) / conf.length;
    out.ece = expectedCalibrationError(calibrationBins(conf));
  }
  return out;
}
