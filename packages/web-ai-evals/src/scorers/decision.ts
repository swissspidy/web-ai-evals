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

/** Exposed for tests and custom scorers; `decisions()` calls it with the task's questions. */
export function aggregateDecisions(items: AggregateItem[], questions: DecisionQuestion[]): Record<string, number> {
  const out: Record<string, number> = {};
  let brierSum = 0;
  let brierN = 0;
  const conf: { c: number; ok: boolean }[] = [];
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
        const c = d.probabilities[d.label] ?? d.confidence;
        if (c !== undefined) conf.push({ c, ok: right });
      }
    }
    if (n) out[`${q.id}.accuracy`] = ok / n;
    if (maeN) out[`${q.id}.mae`] = maeSum / maeN;
  }
  if (brierN) out.brier = brierSum / brierN;
  if (conf.length) {
    out.confidence = conf.reduce((s, x) => s + x.c, 0) / conf.length;
    let ece = 0;
    for (let b = 0; b < 10; b++) {
      const bin = conf.filter((x) => x.c > b / 10 && x.c <= (b + 1) / 10 + (b === 9 ? 1e-9 : 0));
      if (!bin.length) continue;
      const acc = bin.filter((x) => x.ok).length / bin.length;
      const avg = bin.reduce((s, x) => s + x.c, 0) / bin.length;
      ece += (bin.length / conf.length) * Math.abs(acc - avg);
    }
    out.ece = ece;
  }
  return out;
}
