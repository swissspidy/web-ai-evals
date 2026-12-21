import { createHash } from 'node:crypto';
import { exampleScoreMeans, pairedDiffCI, type CellResult, type ConfidenceInterval, type RunFile } from '../core/index.js';
import { cellLatencyDist, cellTokensPerSecond, cellTtftDist } from './format.js';

export interface FieldChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ScoreDelta {
  metric: string;
  before: number;
  after: number;
  delta: number;
  /** Paired 95% bootstrap CI of `delta` over shared examples (per-example metrics only). */
  ci?: ConfidenceInterval;
  /** True when `ci` excludes 0 (and at least 6 shared examples were compared). */
  significant?: boolean;
  flagged: boolean;
}

export interface LatencyDelta {
  metric: 'ttftMs.p50' | 'totalMs.p50' | 'tokensPerSecond.p50';
  before?: number;
  after?: number;
  ratio?: number;
  flagged: boolean;
}

export interface CellDiff {
  /** dataset/backend, plus browser ids when they differ between sides. */
  key: string;
  before: CellResult;
  after: CellResult;
  envChanges: FieldChange[];
  scores: ScoreDelta[];
  latency: LatencyDelta[];
  statusChanged: boolean;
  /** Examples whose output text differs. */
  changedOutputs: { exampleId: string; before?: string; after?: string }[];
  flags: string[];
}

export interface RunDiff {
  before: { runId: string; startedAt: string; name?: string };
  after: { runId: string; startedAt: string; name?: string };
  cells: CellDiff[];
  onlyBefore: string[];
  onlyAfter: string[];
  /** Human-readable reasons why this diff needs attention. */
  flags: string[];
}

export interface DiffOptions {
  /** Absolute score change that counts as a change. Default 0.05. */
  scoreThreshold?: number;
  /** Relative change that counts for metrics outside 0..1 (counts, lengths). Default 0.2. */
  relativeThreshold?: number;
  /** Latency ratio (after/before or before/after) that counts as a change. Default 1.5. */
  latencyRatio?: number;
  /** Compare a browser in the "before" run with a different browser in "after" (e.g. chrome vs chrome-canary). */
  browsers?: { before: string; after: string };
  /**
   * Flag environment changes to these fields. Default: model, model version, built-in
   * components, dataset hash and prompt hash. Browser version changes are recorded but not flagged.
   */
  flagFields?: string[];
}

/** Short SHA-256 fingerprint of a prompt template so diffs flag changes without publishing raw prompt text. */
const promptDigest = (prompt: string | undefined): string | undefined =>
  prompt === undefined ? undefined : `sha256:${createHash('sha256').update(prompt).digest('hex').slice(0, 12)}`;

const ENV_FIELDS: Array<[string, (c: CellResult) => unknown]> = [
  ['browser.version', (c) => c.environment.browser.version],
  ['browser.headless', (c) => c.environment.browser.headless],
  ['backend.model', (c) => c.environment.backend.model],
  ['backend.modelVersion', (c) => c.environment.backend.modelVersion],
  ['backend.builtInComponents', (c) => modelComponents(c.environment.backend.details?.builtInComponents)],
  ['backend.dtype', (c) => c.environment.backend.dtype],
  ['gpu', (c) => [c.environment.gpu?.vendor, c.environment.gpu?.architecture, c.environment.gpu?.description].filter(Boolean).join(' ') || undefined],
  ['os', (c) => `${c.environment.os.platform} ${c.environment.os.release}`],
  ['dataset.sha256', (c) => c.dataset.sha256],
  ['task.prompt', (c) => promptDigest(c.task.prompt)],
  ['flags', (c) => c.environment.flags.join(' ')],
];

/** Device state Chrome records next to the model (not the model itself): never a model change. */
const DEVICE_STATE_KEYS = new Set(['performanceClass', 'performanceClassGpuId', 'vramMb', 'modelCrashCount']);

function modelComponents(components: unknown): unknown {
  if (!components || typeof components !== 'object') return components;
  return Object.fromEntries(Object.entries(components as Record<string, unknown>).filter(([k]) => !DEVICE_STATE_KEYS.has(k)));
}

const DEFAULT_FLAG_FIELDS = ['backend.modelVersion', 'backend.model', 'backend.builtInComponents', 'dataset.sha256', 'task.prompt'];

function cellKey(c: CellResult, includeBrowser: boolean): string {
  return includeBrowser ? `${c.dataset.id}/${c.backend.id}/${c.environment.browser.id}` : `${c.dataset.id}/${c.backend.id}`;
}

export function diffRuns(before: RunFile, after: RunFile, options: DiffOptions = {}): RunDiff {
  const scoreThreshold = options.scoreThreshold ?? 0.05;
  const latencyRatio = options.latencyRatio ?? 1.5;
  const relativeThreshold = options.relativeThreshold ?? 0.2;
  const flagFields = options.flagFields ?? DEFAULT_FLAG_FIELDS;
  const pick = (run: RunFile, browser?: string) => run.cells.filter((c) => !browser || c.environment.browser.id === browser);
  const cross = !!options.browsers;
  const a = new Map(pick(before, options.browsers?.before).map((c) => [cellKey(c, !cross), c]));
  const b = new Map(pick(after, options.browsers?.after).map((c) => [cellKey(c, !cross), c]));

  const cells: CellDiff[] = [];
  for (const [key, cb] of a) {
    const ca = b.get(key);
    if (!ca) continue;
    cells.push(diffCell(cross ? `${key} (${options.browsers!.before} → ${options.browsers!.after})` : key, cb, ca, scoreThreshold, relativeThreshold, latencyRatio, flagFields));
  }
  const onlyBefore = [...a.keys()].filter((k) => !b.has(k));
  const onlyAfter = [...b.keys()].filter((k) => !a.has(k));
  const flags = [
    ...cells.flatMap((c) => c.flags.map((f) => `${c.key}: ${f}`)),
    // A cell that disappeared (e.g. a browser failed to launch) must not read as "no changes".
    // Comparing two browsers of one run, cells that only one of them runs are expected.
    ...(cross ? [] : onlyBefore.map((k) => `${k}: missing from the after run`)),
    ...(cross ? [] : onlyAfter.map((k) => `${k}: new in the after run`)),
  ];
  return {
    before: { runId: before.runId, startedAt: before.startedAt, name: before.name },
    after: { runId: after.runId, startedAt: after.startedAt, name: after.name },
    cells,
    onlyBefore,
    onlyAfter,
    flags,
  };
}

function diffCell(
  key: string,
  before: CellResult,
  after: CellResult,
  scoreThreshold: number,
  relativeThreshold: number,
  latencyRatio: number,
  flagFields: string[],
): CellDiff {
  const flags: string[] = [];
  const envChanges: FieldChange[] = [];
  for (const [field, get] of ENV_FIELDS) {
    const x = get(before);
    const y = get(after);
    if (JSON.stringify(x) !== JSON.stringify(y)) {
      envChanges.push({ field, before: x, after: y });
      if (flagFields.includes(field)) flags.push(`${field} changed: ${fmt(x)} → ${fmt(y)}`);
    }
  }

  const scores: ScoreDelta[] = [];
  const metrics = new Set(
    [before, after].flatMap((c) => [...Object.keys(c.summary.scores), ...Object.keys(c.summary.aggregates)]),
  );
  for (const metric of metrics) {
    if (metric.includes('.f1:')) continue;
    const x = before.summary.scores[metric] ?? before.summary.aggregates[metric];
    const y = after.summary.scores[metric] ?? after.summary.aggregates[metric];
    if (x === undefined || y === undefined) {
      flags.push(`${metric} ${x === undefined ? 'added' : 'removed'}`);
      continue;
    }
    const delta = y - x;
    // Scores in 0..1 use the absolute threshold; counts and other unbounded metrics
    // (e.g. words per output) use a relative one.
    const bounded = x >= 0 && x <= 1 && y >= 0 && y <= 1;
    const flagged = bounded ? Math.abs(delta) >= scoreThreshold : Math.abs(delta) / Math.max(Math.abs(x), 1e-9) >= relativeThreshold;
    const isPerExample = metric in before.summary.scores && metric in after.summary.scores;
    const paired = isPerExample ? pairedDiffCI(exampleScoreMeans(before.results, metric), exampleScoreMeans(after.results, metric)) : undefined;
    scores.push({
      metric,
      before: x,
      after: y,
      delta,
      ...(paired?.ci ? { ci: paired.ci } : {}),
      ...(paired?.significant !== undefined ? { significant: paired.significant } : {}),
      flagged,
    });
    if (flagged) {
      const lowerBetter = /\.(mae|brier|ece|invalidLabelRate)$/.test(metric);
      const verb = !bounded && !lowerBetter ? 'changed' : (lowerBetter ? delta < 0 : delta > 0) ? 'improved' : 'regressed';
      flags.push(`${metric} ${verb}: ${x.toFixed(3)} → ${y.toFixed(3)}`);
    }
  }

  const latency: LatencyDelta[] = [];
  const lat = (c: CellResult, m: LatencyDelta['metric']) => {
    if (m === 'tokensPerSecond.p50') return cellTokensPerSecond(c);
    return m === 'ttftMs.p50' ? cellTtftDist(c)?.p50 : cellLatencyDist(c)?.p50;
  };
  for (const metric of ['ttftMs.p50', 'totalMs.p50', 'tokensPerSecond.p50'] as const) {
    const x = lat(before, metric);
    const y = lat(after, metric);
    const ratio = x && y ? y / x : undefined;
    const flagged = ratio !== undefined && (ratio >= latencyRatio || ratio <= 1 / latencyRatio);
    latency.push({ metric, before: x, after: y, ratio, flagged });
    if (flagged) flags.push(`${metric} changed ×${ratio!.toFixed(2)}: ${x!.toFixed(1)} → ${y!.toFixed(1)}`);
  }

  const statusChanged = before.load.status !== after.load.status || before.summary.ok !== after.summary.ok;
  if (statusChanged) {
    flags.push(`status changed: ${before.load.status} ${before.summary.ok}/${before.summary.total} ok → ${after.load.status} ${after.summary.ok}/${after.summary.total} ok`);
  }

  const outA = new Map(before.results.filter((r) => r.repeat === 1).map((r) => [r.exampleId, r.output]));
  const changedOutputs = after.results
    .filter((r) => r.repeat === 1 && outA.has(r.exampleId) && (outA.get(r.exampleId) ?? '').trim() !== (r.output ?? '').trim())
    .map((r) => ({ exampleId: r.exampleId, before: outA.get(r.exampleId), after: r.output }));

  return { key, before, after, envChanges, scores, latency, statusChanged, changedOutputs, flags };
}

/** How many outputs a cell diff compared: `changedOutputs` only looks at the first repeat. */
export function comparedOutputs(cell: CellDiff): number {
  const before = new Set(cell.before.results.filter((r) => r.repeat === 1).map((r) => r.exampleId));
  return cell.after.results.filter((r) => r.repeat === 1 && before.has(r.exampleId)).length;
}

function fmt(v: unknown): string {
  if (v === undefined) return '(none)';
  return typeof v === 'string' ? v : JSON.stringify(v);
}
