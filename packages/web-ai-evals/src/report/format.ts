import {
  computeRepeatStats,
  scoreConfidenceInterval,
  tokensPerSecondDistribution,
  type CellResult,
  type ConfidenceInterval,
  type Distribution,
  type RepeatStats,
} from '../core/index.js';

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function ms(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  if (v >= 10_000) return `${(v / 1000).toFixed(1)} s`;
  if (v >= 1000) return `${(v / 1000).toFixed(2)} s`;
  return `${v.toFixed(0)} ms`;
}

export function num(v: number | undefined, digits = 1): string {
  return v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(digits);
}

export function score(v: number | undefined): string {
  return v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(3);
}

export function pct(v: number | undefined): string {
  return v === undefined || !Number.isFinite(v) ? '—' : `${(v * 100).toFixed(1)}%`;
}

export function signed(v: number, digits = 3): string {
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;
}

export function fmtCi(ci: ConfidenceInterval | undefined, digits = 3): string {
  if (!ci) return '—';
  return `${ci.low.toFixed(digits)}–${ci.high.toFixed(digits)}`;
}

export function fmtDeltaCi(ci: ConfidenceInterval | undefined, digits = 3): string {
  if (!ci) return '—';
  return `[${signed(ci.low, digits)}, ${signed(ci.high, digits)}]`;
}

/** Warm TTFT distribution, falling back to all examples when no warm examples exist. */
export function cellTtftDist(cell: CellResult): Distribution | undefined {
  return cell.summary.warm?.ttftMs ?? cell.summary.ttftMs;
}

/** Warm total-latency distribution, falling back to all examples when no warm examples exist. */
export function cellLatencyDist(cell: CellResult): Distribution | undefined {
  return cell.summary.warm?.totalMs ?? cell.summary.totalMs;
}

/**
 * Warm decode throughput distribution (tokens/s) for a cell. Re-evaluates
 * per-example timings when present so stored runs from before sparse-sample
 * suppression still hide rates derived from a tiny share of examples.
 */
export function cellTokensPerSecondDist(cell: CellResult): Distribution | undefined {
  const stored = cell.summary.warm?.tokensPerSecond ?? cell.summary.tokensPerSecond;
  if (!stored) return undefined;
  const ok = cell.results.filter((r) => r.status === 'ok');
  const warm = ok.filter((r) => r.phase === 'warm');
  const pool = warm.length ? warm : ok;
  const hasSamples = ok.some((r) => typeof r.timings.tokensPerSecond === 'number' && Number.isFinite(r.timings.tokensPerSecond));
  if (!hasSamples) return stored;
  return tokensPerSecondDistribution(pool);
}

/** Median warm decode throughput (tokens/s) for a cell. */
export function cellTokensPerSecond(cell: CellResult): number | undefined {
  return cellTokensPerSecondDist(cell)?.p50;
}

/** 95% confidence interval for a cell's score, computed on the fly for older run files. */
export function cellScoreCI(cell: CellResult, metric: string): ConfidenceInterval | undefined {
  if (cell.load.status !== 'ok' || cell.summary.ok === 0) return undefined;
  if (cell.summary.scoreCIs?.[metric]) return cell.summary.scoreCIs[metric];
  if (!cell.results.length) return undefined;
  return scoreConfidenceInterval(cell.results, metric);
}

/** Repeat variability stats for a cell, computed on the fly for older run files. */
export function cellRepeatStats(cell: CellResult): RepeatStats | undefined {
  if (cell.summary.repeatStats) return cell.summary.repeatStats;
  if (!cell.results.length) return undefined;
  return computeRepeatStats(cell.results, cell.scorers);
}

/** Total and per-result API cost in USD for a cell whose backend recorded `extra.costUsd`. */
export function cellCostUsd(cell: CellResult): { total: number; perResult: number; n: number } | undefined {
  let total = 0;
  let n = 0;
  for (const r of cell.results) {
    const c = r.extra?.costUsd;
    if (typeof c === 'number' && Number.isFinite(c)) {
      total += c;
      n++;
    }
  }
  return n > 0 ? { total, perResult: total / n, n } : undefined;
}

export function fmtUsd(v: number | undefined): string {
  if (v === undefined || !Number.isFinite(v)) return '—';
  if (v === 0) return '$0.00';
  if (v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(2)}`;
}

/** Human label for the model behind a cell. */
export function modelLabel(cell: CellResult): string {
  const b = cell.environment.backend;
  const parts = [b.model ?? cell.backend.model ?? builtInName(cell)];
  if (b.dtype) parts.push(b.dtype);
  if (b.device && cell.backend.kind === 'transformers') parts.push(b.device);
  return parts.filter(Boolean).join(' · ');
}

function builtInName(cell: CellResult): string {
  const browser = cell.environment.browser.name;
  if (cell.backend.kind === 'prompt-api') return browser.includes('Edge') ? 'Edge built-in model' : 'Gemini Nano';
  return `${browser} built-in`;
}

export function cellStatus(cell: CellResult): { label: string; kind: 'good' | 'warning' | 'critical' } {
  const s = cell.summary;
  if (cell.load.status === 'unavailable') return { label: 'unavailable', kind: 'critical' };
  if (cell.load.status !== 'ok') return { label: `load ${cell.load.status}`, kind: 'critical' };
  if (s.ok === s.total) return { label: 'ok', kind: 'good' };
  return { label: `${s.ok}/${s.total} ok`, kind: s.ok === 0 ? 'critical' : 'warning' };
}
