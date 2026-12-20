import {
  computeParity,
  exampleScoreMeans,
  pairedDiffCI,
  type CellResult,
  type ConfidenceInterval,
  type DecisionQuestion,
  type Example,
  type PairedDiff,
  type ParityResult,
  type RunFile,
} from '../core/index.js';
import { aggregateDecisions, calibrationBins, decisionConfidences, type CalibrationBin } from '../scorers/decision.js';
import { comparedOutputs, type RunDiff } from './diff.js';
import {
  cellCostUsd,
  cellLatencyDist,
  cellRepeatStats,
  cellScoreCI,
  cellStatus,
  cellTokensPerSecond,
  cellTokensPerSecondDist,
  cellTtftDist,
  esc,
  fmtCi,
  fmtDeltaCi,
  fmtUsd,
  modelLabel,
  ms,
  num,
  pct,
  score,
  signed,
} from './format.js';

export interface ReportOptions {
  title?: string;
  /** Intro paragraph (plain text). */
  description?: string;
  /** Max examples shown per dataset in the example browser. Default 60. */
  maxExamples?: number;
  /**
   * Dataset examples keyed by dataset sha256 (see `loadRunExamples`). The
   * calibration chart needs their expected answers and is left out without them.
   */
  examples?: Record<string, Example[]>;
}

/** Categorical slots from the dataviz reference palette (light, dark). Fixed order, never cycled. */
const SERIES = [
  ['#2a78d6', '#3987e5'],
  ['#eb6834', '#d95926'],
  ['#1baf7a', '#199e70'],
  ['#eda100', '#c98500'],
  ['#e87ba4', '#d55181'],
  ['#008300', '#008300'],
  ['#4a3aa7', '#9085e9'],
  ['#e34948', '#e66767'],
];

const CSS = `
:root {
  color-scheme: light;
  --page: #f9f9f7; --surface: #fcfcfb; --ink: #0b0b0b; --ink-2: #52514e; --muted: #898781;
  --grid: #e1e0d9; --axis: #c3c2b7; --border: rgba(11,11,11,0.10);
  --good: #0ca30c; --good-text: #006300; --warning: #fab219; --critical: #d03b3b;
  ${SERIES.map(([l], i) => `--s${i + 1}: ${l};`).join(' ')}
  --s0: var(--ink-2); --on-s0: #ffffff; --on-s1: #ffffff; --on-s2: #0b0b0b; --on-s3: #0b0b0b;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --page: #0d0d0d; --surface: #1a1a19; --ink: #ffffff; --ink-2: #c3c2b7; --muted: #898781;
    --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10); --good-text: #0ca30c;
    ${SERIES.map(([, d], i) => `--s${i + 1}: ${d};`).join(' ')}
    --on-s0: #0b0b0b; --on-s1: #0b0b0b; --on-s2: #0b0b0b; --on-s3: #0b0b0b;
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --page: #0d0d0d; --surface: #1a1a19; --ink: #ffffff; --ink-2: #c3c2b7; --muted: #898781;
  --grid: #2c2c2a; --axis: #383835; --border: rgba(255,255,255,0.10); --good-text: #0ca30c;
  ${SERIES.map(([, d], i) => `--s${i + 1}: ${d};`).join(' ')}
  --on-s0: #0b0b0b; --on-s1: #0b0b0b; --on-s2: #0b0b0b; --on-s3: #0b0b0b;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--page); color: var(--ink); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 1180px; margin: 0 auto; padding: 24px 16px 64px; }
h1 { font-size: 28px; margin: 0 0 4px; }
h2 { font-size: 21px; margin: 40px 0 8px; }
h3 { font-size: 16px; margin: 24px 0 8px; }
p, li { color: var(--ink-2); max-width: 75ch; }
code { font-size: 13px; }
.meta { color: var(--muted); font-size: 13px; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 16px; margin: 12px 0; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; font-size: 13px; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--grid); vertical-align: top; }
th { color: var(--ink-2); font-weight: 600; white-space: nowrap; }
td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.key { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 6px; vertical-align: baseline; }
.status { white-space: nowrap; }
.status::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; background: var(--muted); }
.status.good::before { background: var(--good); } .status.warning::before { background: var(--warning); } .status.critical::before { background: var(--critical); }
.why { color: var(--muted); font-size: 12px; display: block; max-width: 40ch; }
.ci { color: var(--muted); font-size: 11px; display: block; font-variant-numeric: tabular-nums; white-space: nowrap; }
.chart .whisker { stroke-width: 1.5; stroke-opacity: 0.55; stroke-linecap: round; pointer-events: none; }
.scroll:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; border-radius: 4px; }
details > summary { cursor: pointer; color: var(--ink-2); margin: 8px 0; }
.out { max-width: 36ch; white-space: pre-wrap; word-break: break-word; }
details.out summary { cursor: pointer; list-style: none; }
details.out .more, details.out .less { color: var(--ink-2); font-size: .85em; text-decoration: underline; }
details.out .less, details.out[open] .more, details.out[open] .pv { display: none; }
details.out[open] .less { display: inline; }
.sc { font-variant-numeric: tabular-nums; color: var(--muted); font-size: 12px; }
.chart { width: 100%; max-width: 820px; height: auto; display: block; }
.chart text { fill: var(--muted); font-size: 12px; }
.chart .lbl { fill: var(--ink-2); font-size: 12px; }
.chart .gridline { stroke: var(--grid); stroke-width: 1; }
.chart .axis { stroke: var(--axis); stroke-width: 1; }
.chart .pt { stroke: var(--surface); stroke-width: 2; }
.chart .hit { fill: transparent; cursor: default; }
.chart .hit:focus-visible { outline: none; stroke: var(--ink); stroke-width: 1.5; }
.chart .ref { fill: var(--surface); stroke-width: 2; }
.chart .link { stroke: var(--axis); stroke-width: 3; stroke-linecap: round; }
.chart .link.flagged { stroke: var(--critical); }
.chart text.flag { fill: var(--critical); font-weight: 600; }
.chart .diag { stroke: var(--muted); stroke-width: 1; stroke-dasharray: 4 4; }
.chart .series { fill: none; stroke-width: 2; stroke-linejoin: round; }
.chart.compact { max-width: 560px; }
.legend .dash { display: inline-block; width: 18px; border-top: 1.5px dashed var(--muted); margin-right: 6px; vertical-align: middle; }
.legend .ring { background: var(--surface); border: 2px solid var(--muted); width: 10px; height: 10px; }
.chart .num { font-size: 10px; font-weight: 600; text-anchor: middle; pointer-events: none; }
.legend .key.diamond { border-radius: 1px; transform: rotate(45deg) scale(.85); }
ol.ranked { columns: 2 300px; column-gap: 24px; font-size: 13px; color: var(--ink-2); margin: 8px 0 0; padding: 0; list-style: none; }
ol.ranked li { break-inside: avoid; display: flex; gap: 8px; align-items: baseline; padding: 1px 0; }
ol.ranked .n { display: inline-flex; justify-content: center; align-items: center; flex: none; width: 18px; height: 18px; border-radius: 50%; font-size: 10px; font-weight: 600; align-self: center; }
ol.ranked .n.diamond { border-radius: 2px; }
ol.ranked .v { margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 13px; color: var(--ink-2); margin: 4px 0 8px; padding: 0; list-style: none; }
#tip { position: fixed; pointer-events: none; background: var(--surface); color: var(--ink); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font-size: 12px; box-shadow: 0 2px 8px rgba(0,0,0,.12); display: none; max-width: 320px; z-index: 10; }
#tip strong { font-size: 14px; }
.flag { color: var(--critical); }
.up { color: var(--good-text); }
`;

const TOOLTIP_JS = `
(() => {
  const tip = document.getElementById('tip');
  const show = (el, x, y) => {
    tip.replaceChildren();
    const lines = JSON.parse(el.dataset.tip);
    lines.forEach((line, i) => {
      const row = document.createElement(i === 0 ? 'strong' : 'div');
      row.textContent = line;
      tip.appendChild(row);
      if (i === 0) tip.appendChild(document.createElement('br'));
    });
    tip.style.display = 'block';
    const r = tip.getBoundingClientRect();
    tip.style.left = Math.min(x + 12, innerWidth - r.width - 8) + 'px';
    tip.style.top = Math.max(8, y - r.height - 12) + 'px';
  };
  // Escape hides the tooltip and keeps it hidden until the pointer or focus moves to another point.
  let current = null;
  let dismissed = null;
  const hide = () => (tip.style.display = 'none');
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tip.style.display === 'block') { dismissed = current; hide(); }
  });
  document.querySelectorAll('[data-tip]').forEach((el) => {
    el.addEventListener('pointermove', (e) => { if (el !== dismissed) { current = el; show(el, e.clientX, e.clientY); } });
    el.addEventListener('pointerleave', () => { if (el === dismissed) dismissed = null; hide(); });
    el.addEventListener('focus', () => { dismissed = null; current = el; const r = el.getBoundingClientRect(); show(el, r.right, r.top); });
    el.addEventListener('blur', hide);
  });
})();
`;

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
${body}
</main>
<div id="tip" role="status"></div>
<script>${TOOLTIP_JS}</script>
</body>
</html>`;
}

/** Stable label for a cell across merged runs. */
function cellLabel(cell: CellResult, multiBrowser: boolean): string {
  const host = cell.key.includes(' @ ') ? ` @ ${cell.key.split(' @ ')[1]}` : '';
  return (multiBrowser ? `${cell.backend.id} · ${cell.environment.browser.id}` : cell.backend.id) + host;
}

function hostLabel(run: RunFile): string {
  const gpu = run.cells.find((c) => c.environment.gpu?.description || c.environment.gpu?.vendor)?.environment.gpu;
  const platform = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[run.host.platform] ?? run.host.platform;
  return gpu ? `${platform} ${gpu.description || gpu.vendor}` : `${platform} ${run.host.cores}-core CPU`;
}

/** Merge cells from several runs; cells whose key repeats across runs get the host appended. */
function mergeCells(runs: RunFile[], runIndex?: Map<CellResult, number>): CellResult[] {
  const count = new Map<string, number>();
  for (const r of runs) for (const c of r.cells) count.set(c.key, (count.get(c.key) ?? 0) + 1);
  const labels = runs.map(hostLabel);
  // Two runs from the same kind of host still need distinct keys: number them.
  const suffix = runs.map((r, i) => (labels.filter((l) => l === labels[i]).length > 1 ? `${labels[i]} #${i + 1}` : labels[i]));
  return runs.flatMap((r, i) =>
    r.cells.map((c) => {
      const merged = (count.get(c.key) ?? 0) > 1 ? { ...c, key: `${c.key} @ ${suffix[i]}` } : c;
      runIndex?.set(merged, i);
      return merged;
    }),
  );
}

interface Series {
  label: string;
  /** CSS slot: --s1..3 for the families on the device, --s0 (neutral) for cloud. */
  color: number;
  family: Family;
}

type Family = 'built-in' | 'in-page' | 'native' | 'cloud';

/**
 * A report has more backends than a chart can tell apart by color (more than eight hues fail
 * colorblind checks), so color shows the family, the same in every chart and table, and the
 * name comes from the label, number or legend next to it. Cloud models are a neutral diamond.
 */
const FAMILIES: { id: Family; color: number; label: string }[] = [
  { id: 'built-in', color: 1, label: 'built-in AI (browser API)' },
  { id: 'in-page', color: 2, label: 'in-page model (WebLLM, Transformers.js)' },
  { id: 'native', color: 3, label: 'native reference (Node, Bun)' },
  { id: 'cloud', color: 0, label: 'cloud API' },
];

function familyOf(cell: CellResult): Family {
  const { kind, runtime } = cell.backend;
  if (kind === 'cloud' || runtime === 'cloud') return 'cloud';
  if (runtime === 'node' || runtime === 'bun') return 'native';
  return kind === 'webllm' || kind === 'transformers' || kind === 'mock' ? 'in-page' : 'built-in';
}

function assignColors(cells: CellResult[], multiBrowser: boolean): Map<string, Series> {
  const map = new Map<string, Series>();
  for (const c of cells) {
    const family = familyOf(c);
    map.set(c.key, { label: cellLabel(c, multiBrowser), color: FAMILIES.find((f) => f.id === family)!.color, family });
  }
  return map;
}

/** Legend of the families present, for charts and tables colored by family. */
function familyLegend(series: Series[]): string {
  const present = FAMILIES.filter((f) => series.some((s) => s.family === f.id));
  return `<ul class="legend">${present
    .map((f) => `<li><span class="key${f.id === 'cloud' ? ' diamond' : ''}" style="background:var(--s${f.color})"></span>${esc(f.label)}</li>`)
    .join('')}</ul>`;
}

/** A score axis zoomed to the data: nice round ticks, inside 0..1 when every value is. */
function scoreDomain(values: number[]): { lo: number; hi: number; step: number; decimals: number } {
  const min = Math.min(...values), max = Math.max(...values);
  const pad = Math.max((max - min) * 0.08, 0.01);
  const lo0 = min - pad, hi0 = max + pad;
  const step = [0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5, 1].find((st) => Math.ceil(hi0 / st) - Math.floor(lo0 / st) <= 6) ?? 1;
  const inUnit = min >= 0 && max <= 1;
  let lo = Math.floor(lo0 / step) * step;
  let hi = Math.ceil(hi0 / step) * step;
  if (inUnit) {
    lo = Math.max(0, lo);
    hi = Math.min(1, hi);
  }
  return { lo, hi, step, decimals: step < 0.1 && step !== 0.05 ? 3 : 2 };
}

function latencyOf(cell: CellResult): number | undefined {
  return cellLatencyDist(cell)?.p50;
}

function fmtMsCi(ci: ConfidenceInterval | undefined): string | undefined {
  return ci ? `95% CI ${ms(ci.low)}–${ms(ci.high)} (n=${ci.n})` : undefined;
}

function scatter(cells: CellResult[], colors: Map<string, Series>, primary: string): string {
  const pts = cells
    .map((c) => ({ c, x: latencyOf(c), y: c.summary.scores[primary], ci: cellScoreCI(c, primary) }))
    .filter((p): p is { c: CellResult; x: number; y: number; ci: ConfidenceInterval | undefined } => p.x !== undefined && p.x > 0 && p.y !== undefined)
    // Numbered by rank: 1 is the best score (the faster one on a tie).
    .sort((a, b) => b.y - a.y || a.x - b.x);
  if (!pts.length) return '<p class="meta">No backend produced results for this dataset, so there is nothing to plot.</p>';
  const W = 760, H = 340, L = 56, R = 24, T = 16, B = 44;
  const xs = pts.map((p) => p.x);
  let lo = Math.floor(Math.log10(Math.min(...xs)));
  let hi = Math.ceil(Math.log10(Math.max(...xs)));
  if (hi === lo) hi = lo + 1;
  const dom = scoreDomain(pts.flatMap((p) => (p.ci ? [p.y, p.ci.low, p.ci.high] : [p.y])));
  const X = (v: number) => L + ((Math.log10(v) - lo) / (hi - lo)) * (W - L - R);
  const Y = (v: number) => T + (1 - (v - dom.lo) / (dom.hi - dom.lo || 1)) * (H - T - B);
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Quality (${esc(primary)}) with 95% confidence intervals against median latency per backend">`;
  for (let v = dom.lo; v <= dom.hi + 1e-9; v += dom.step) {
    svg += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${v.toFixed(dom.decimals)}</text>`;
  }
  for (let e = lo; e <= hi; e++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** e;
      if (Math.log10(v) > hi) continue;
      const x = X(v);
      svg += `<line class="axis" x1="${x}" x2="${x}" y1="${H - B}" y2="${H - B + 4}"/><text x="${x}" y="${H - B + 18}" text-anchor="middle">${esc(ms(v))}</text>`;
    }
  }
  svg += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  svg += `<text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle">median latency per example (warm, log scale) →</text>`;
  svg += `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" transform="rotate(-90 14 ${(T + H - B) / 2})">${esc(primary)} ↑</text>`;

  // Draw 95% CI whiskers behind all markers; markers worst first so the best sit on top.
  const whiskers: string[] = [];
  const items: string[] = [];
  pts.forEach((p, i) => {
    const s = colors.get(p.c.key)!;
    const n = i + 1;
    const x = X(p.x), y = Y(p.y);
    if (p.ci && p.ci.high > p.ci.low) {
      const yLo = Y(p.ci.low), yHi = Y(p.ci.high);
      whiskers.push(
        `<line class="whisker" stroke="var(--s${s.color})" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${yHi.toFixed(1)}" y2="${yLo.toFixed(1)}"/>` +
          `<line class="whisker" stroke="var(--s${s.color})" x1="${(x - 3.5).toFixed(1)}" x2="${(x + 3.5).toFixed(1)}" y1="${yHi.toFixed(1)}" y2="${yHi.toFixed(1)}"/>` +
          `<line class="whisker" stroke="var(--s${s.color})" x1="${(x - 3.5).toFixed(1)}" x2="${(x + 3.5).toFixed(1)}" y1="${yLo.toFixed(1)}" y2="${yLo.toFixed(1)}"/>`,
      );
    }
    const latCi = fmtMsCi(cellLatencyDist(p.c)?.p50Ci);
    const tip = [
      `${n}. ${primary} ${score(p.y)}${p.ci ? ` (95% CI ${fmtCi(p.ci)})` : ''}`,
      s.label,
      modelLabel(p.c),
      `median latency ${ms(p.x)}${latCi ? ` · ${latCi}` : ''}`,
      `TTFT p50 ${ms(cellTtftDist(p.c)?.p50)}`,
      `tokens/s p50 ${num(cellTokensPerSecond(p.c))}`,
      `${p.c.summary.ok}/${p.c.summary.total} ok`,
    ];
    const mark =
      s.family === 'cloud'
        ? `<rect class="pt" x="${x - 8}" y="${y - 8}" width="16" height="16" rx="2" transform="rotate(45 ${x} ${y})" fill="var(--s${s.color})"/>`
        : `<circle class="pt" cx="${x}" cy="${y}" r="9" fill="var(--s${s.color})"/>`;
    items.unshift(
      `${mark}<text class="num" x="${x}" y="${y + 3.5}" style="fill:var(--on-s${s.color})">${n}</text>` +
        `<circle class="hit" cx="${x}" cy="${y}" r="14" tabindex="0" data-tip="${esc(JSON.stringify(tip))}"/>`,
    );
  });
  svg += whiskers.join('') + items.join('') + '</svg>';
  const list = `<ol class="ranked">${pts
    .map((p, i) => {
      const s = colors.get(p.c.key)!;
      return `<li><span class="n${s.family === 'cloud' ? ' diamond' : ''}" style="background:var(--s${s.color});color:var(--on-s${s.color})">${i + 1}</span>${esc(s.label)}<span class="v">${score(p.y)} · ${esc(ms(p.x))}</span></li>`;
    })
    .join('')}</ol>`;
  const hasCi = pts.some((p) => p.ci && p.ci.high > p.ci.low);
  const notes = [
    dom.lo > 0 || dom.hi < 1 ? `The ${esc(primary)} axis is zoomed to ${dom.lo.toFixed(dom.decimals)}–${dom.hi.toFixed(dom.decimals)} so close scores stay apart.` : '',
    hasCi ? 'Vertical bars show 95% confidence intervals across examples (overlapping bars do not replace the paired test in the table below).' : '',
  ].filter(Boolean);
  const zoomed = notes.length ? `<p class="meta">${notes.join(' ')}</p>` : '';
  return familyLegend(pts.map((p) => colors.get(p.c.key)!)) + svg + list + zoomed;
}

/**
 * Paired difference of each cell against the highest-scoring cell on the same dataset contents.
 * When both local and cloud cells are present, compares against the best local (non-cloud) cell
 * so on-device ties stay visible and cloud rows show how much quality they add over local.
 */
function compareToBest(cells: CellResult[], primary: string): { best?: CellResult; localOnly: boolean; diffs: Map<string, PairedDiff> } {
  const diffs = new Map<string, PairedDiff>();
  const ok = cells.filter((c) => c.load.status === 'ok' && c.summary.ok > 0 && c.summary.scores[primary] !== undefined);
  if (ok.length < 2) return { localOnly: false, diffs };
  const local = ok.filter((c) => familyOf(c) !== 'cloud');
  const localOnly = local.length > 0 && local.length < ok.length;
  const pool = localOnly ? local : ok;
  const best = [...pool].sort((a, b) => b.summary.scores[primary] - a.summary.scores[primary] || (latencyOf(a) ?? Infinity) - (latencyOf(b) ?? Infinity))[0];
  const bestMeans = exampleScoreMeans(best.results, primary);
  if (bestMeans.size < 6) return { localOnly, diffs };
  for (const c of ok) {
    if (c === best || c.dataset.sha256 !== best.dataset.sha256) continue;
    const d = pairedDiffCI(bestMeans, exampleScoreMeans(c.results, primary));
    if (d && d.n >= 6) diffs.set(c.key, d);
  }
  return diffs.size ? { best, localOnly, diffs } : { localOnly, diffs };
}

function vsBestCell(c: CellResult, best: CellResult | undefined, localOnly: boolean, d: PairedDiff | undefined): string {
  if (c === best) return `<strong>${localOnly ? 'best local' : 'best'}</strong>`;
  if (!d) return '—';
  const tag = d.significant ? '' : ' · tie';
  const ci = d.ci ? `<span class="ci" title="paired 95% bootstrap CI vs ${esc(best?.backend.id ?? 'best')} (n=${d.n})">${esc(fmtDeltaCi(d.ci))}${tag}</span>` : '';
  return `${signed(d.delta)}${ci}`;
}

function summaryTable(cells: CellResult[], colors: Map<string, Series>, parity: ParityResult[] = [], datasetId = ''): string {
  const byKey = new Map(parity.map((p) => [p.key, p]));
  const scorers = [...new Set(cells.flatMap((c) => c.scorers))];
  const primary = cells[0]?.scorers[0];
  const { best, localOnly, diffs: vsBest } = primary ? compareToBest(cells, primary) : { best: undefined, localOnly: false, diffs: new Map<string, PairedDiff>() };
  const hasRepeats = cells.some((c) => (cellRepeatStats(c)?.repeats ?? 1) > 1);
  const hasCost = cells.some((c) => cellCostUsd(c) !== undefined);
  const aggregates = [...new Set(cells.flatMap((c) => Object.keys(c.summary.aggregates)))].filter((k) => !k.includes('.f1:'));
  const head = [
    '<th>Backend</th><th>Model</th><th>Browser</th><th>Status</th>',
    ...scorers.map((s) => `<th class="n">${esc(s)}</th>`),
    ...(best
      ? [
          `<th class="n" title="paired difference on ${esc(primary)} vs the top-scoring ${localOnly ? 'local (non-cloud) ' : ''}cell, with 95% bootstrap CI">${localOnly ? 'vs best local' : 'vs best'}</th>`,
        ]
      : []),
    ...(hasRepeats ? ['<th class="n" title="passes per example, SD of per-repeat primary score, and share of identical outputs">Repeats</th>'] : []),
    ...aggregates.map((a) => `<th class="n">${esc(a)}</th>`),
    ...(parity.length ? ['<th class="n" title="primary metric minus the native reference run of the same model">vs reference</th>'] : []),
    '<th class="n">TTFT p50</th><th class="n">Latency p50</th><th class="n">Latency p95</th><th class="n">Tokens/s p50</th><th class="n">Load</th>',
    ...(hasCost ? ['<th class="n" title="total estimated API cost in USD from configured token prices">Cost</th>'] : []),
  ].join('');
  const rows = cells.map((c) => {
    const s = colors.get(c.key)!;
    const st = cellStatus(c);
    const why = c.load.status !== 'ok' && c.load.error ? `<span class="why">${esc(c.load.error)}</span>` : '';
    const load = c.load.loadMs !== undefined ? `${ms(c.load.loadMs)}${c.load.downloaded ? ' (download)' : ''}` : '—';
    const ttft = cellTtftDist(c);
    const lat = cellLatencyDist(c);
    const tpsDist = cellTokensPerSecondDist(c);
    const tps = tpsDist?.p50;
    const tpsBasis =
      tps !== undefined
        ? (c.results.find((r) => r.timings.tokensPerSecond !== undefined)?.timings.tokensPerSecondBasis ??
          c.results.find((r) => r.timings.tokenCountSource)?.timings.tokenCountSource)
        : undefined;
    const tpsTitle = tpsDist
      ? `basis: ${tpsBasis ?? 'n/a'}, n=${tpsDist.n}${tpsDist.p50Ci ? `, 95% CI ${num(tpsDist.p50Ci.low)}–${num(tpsDist.p50Ci.high)}` : ''}`
      : 'n/a';
    const rs = cellRepeatStats(c);
    const repHtml = hasRepeats
      ? `<td class="n">${rs ? `${rs.repeats}×<span class="ci">${[rs.scoreSd[primary] !== undefined ? `SD ${score(rs.scoreSd[primary])}` : '', rs.outputAgreement !== undefined ? `${pct(rs.outputAgreement)} same` : ''].filter(Boolean).join(' · ')}</span>` : '1×'}</td>`
      : '';
    return `<tr>
<td><span class="key${s.family === 'cloud' ? ' diamond' : ''}" style="background:var(--s${s.color})"></span>${esc(c.backend.id)}</td>
<td>${esc(modelLabel(c))}${c.environment.backend.modelVersion ? `<span class="why">version ${esc(c.environment.backend.modelVersion)}</span>` : ''}</td>
<td>${esc(c.environment.browser.id)} ${esc(c.environment.browser.version)}</td>
<td><span class="status ${st.kind}">${esc(st.label)}</span>${why}</td>
${scorers
  .map((k) => {
    const ci = cellScoreCI(c, k);
    const digits = k === 'words' ? 1 : 3;
    const val = k === 'words' ? num(c.summary.scores[k], 1) : score(c.summary.scores[k]);
    const ciHtml = ci ? `<span class="ci" title="95% CI (${esc(ci.method)}, n=${ci.n})">${esc(fmtCi(ci, digits))}</span>` : '';
    return `<td class="n">${val}${ciHtml}</td>`;
  })
  .join('')}
${best ? `<td class="n">${vsBestCell(c, best, localOnly, vsBest.get(c.key))}</td>` : ''}
${repHtml}
${aggregates.map((k) => `<td class="n">${score(c.summary.aggregates[k])}</td>`).join('')}
${parity.length ? `<td class="n">${parityCell(byKey.get(c.key))}</td>` : ''}
<td class="n"${ttft?.p50Ci ? ` title="${esc(fmtMsCi(ttft.p50Ci))}"` : ''}>${ms(ttft?.p50)}</td>
<td class="n"${lat?.p50Ci ? ` title="${esc(fmtMsCi(lat.p50Ci))}"` : ''}>${ms(lat?.p50)}</td>
<td class="n">${ms(lat?.p95)}</td>
<td class="n" title="${esc(tpsTitle)}">${num(tps)}${tps !== undefined && tpsBasis === 'chunks' ? '<span class="ci">chunks/s</span>' : ''}</td>
<td class="n">${load}</td>
${hasCost ? (() => { const cost = cellCostUsd(c); return `<td class="n"${cost ? ` title="${esc(`${fmtUsd(cost.perResult)}/result (n=${cost.n})`)}"` : ''}>${esc(fmtUsd(cost?.total))}</td>`; })() : ''}
</tr>`;
  });
  return `<div class="scroll" tabindex="0" role="region" aria-label="${esc(datasetId ? `${datasetId} summary` : 'Summary')}"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function parityCell(p: ParityResult | undefined): string {
  if (!p) return '—';
  if (p.delta === undefined) return '<span class="why">no score</span>';
  return `<span class="${p.flagged ? 'flag' : ''}" title="vs ${esc(p.reference)}">${signed(p.delta)}</span>`;
}

/** Dumbbell chart: per pair, the reference score and the browser score on one 0..1 axis. */
function parityChart(parity: ParityResult[], colors: Map<string, Series>): string {
  const pairs = parity.filter((p) => p.score !== undefined && p.referenceScore !== undefined);
  if (!pairs.length) return '';
  const metric = pairs[0].metric;
  // Each row: the pair's label on its own line (so long labels never collide with the marks), the track below it.
  const W = 760, L = 16, R = 150, T = 8, ROW = 46, B = 46;
  const H = T + pairs.length * ROW + B;
  const X = (v: number) => L + Math.max(0, Math.min(1, v)) * (W - L - R);
  const axisY = T + pairs.length * ROW + 6;
  let svg = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`${metric} of each browser run next to its reference run`)}">`;
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    svg += `<line class="gridline" x1="${X(v)}" x2="${X(v)}" y1="${T}" y2="${axisY}"/><text x="${X(v)}" y="${axisY + 18}" text-anchor="middle">${v.toFixed(2)}</text>`;
  }
  svg += `<line class="axis" x1="${L}" x2="${W - R}" y1="${axisY}" y2="${axisY}"/>`;
  svg += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle">${esc(metric)} (mean over the examples both runs attempted) →</text>`;
  pairs.forEach((p, i) => {
    const s = colors.get(p.key);
    const r = colors.get(p.reference);
    const label = `${s?.label ?? p.key} vs ${r?.label ?? p.reference}`;
    const top = T + i * ROW;
    const y = top + 32;
    const xb = X(p.score!);
    const xr = X(p.referenceScore!);
    const tip = [
      `${metric} ${score(p.score)} vs ${score(p.referenceScore)}`,
      label,
      `Δ ${p.delta === undefined ? '—' : signed(p.delta)}${p.deltaCi ? ` (95% CI ${fmtDeltaCi(p.deltaCi)})` : ''}${p.flagged ? ' (flagged)' : ''}`,
      p.compared ? `same output ${pct(p.agreement)} of ${p.compared} compared` : 'no example succeeded in both runs',
      `mean |Δ| per example ${score(p.meanAbsDiff)}`,
      `failed only here ${p.failedOnlyHere}`,
    ];
    svg += `<text class="lbl" x="${L}" y="${top + 13}">${esc(label)}</text>`;
    // A browser run that answered no shared example has no score to place: show the reference alone.
    // (Runs files from before okHere existed: no example compared and some failed only here.)
    const failed = p.okHere !== undefined ? p.okHere === 0 : !p.compared && p.failedOnlyHere > 0;
    if (!failed) svg += `<line class="link${p.flagged ? ' flagged' : ''}" x1="${xr}" x2="${xb}" y1="${y}" y2="${y}"/>`;
    // The ring is larger than the dot, so it stays visible when both scores are the same.
    svg += `<circle class="ref" cx="${xr}" cy="${y}" r="8" stroke="var(--s${r?.color ?? 3})"/>`;
    if (!failed) svg += `<circle class="pt" cx="${xb}" cy="${y}" r="5" fill="var(--s${s?.color ?? 2})"/>`;
    svg += `<text x="${W - R + 12}" y="${y + 4}">${esc(failed ? 'browser run failed' : p.agreement === undefined ? 'none compared' : `${pct(p.agreement)} same`)}</text>`;
    if (p.flagged) svg += `<text class="flag" x="${W - R + 12}" y="${top + 13}">flagged</text>`;
    svg += `<rect class="hit" x="${L - 4}" y="${top}" width="${W - L}" height="${ROW - 4}" rx="4" tabindex="0" data-tip="${esc(JSON.stringify(tip))}"/>`;
  });
  svg += '</svg>';
  const legend = `<ul class="legend"><li><span class="key ring"></span>reference run</li><li><span class="key" style="background:var(--muted)"></span>browser run</li><li><span class="flag">flagged</span>: |Δ| ≥ 0.05 or examples that only fail in the browser</li></ul>`;
  return `${legend}${svg}<p class="meta">Each row is one model: the ring is its reference run, the dot its browser run; the longer the line, the bigger the gap. On the right, the share of examples where both runs wrote the same output.</p>`;
}

function parityTable(parity: ParityResult[], colors: Map<string, Series>): string {
  if (!parity.length) return '';
  const rows = parity.map((p) => {
    const s = colors.get(p.key);
    const r = colors.get(p.reference);
    return `<tr>
<td>${s ? `<span class="key" style="background:var(--s${s.color})"></span>${esc(s.label)}` : esc(p.key)}</td>
<td>${r ? esc(r.label) : esc(p.reference)}</td>
<td class="n">${score(p.score)}</td>
<td class="n">${score(p.referenceScore)}</td>
<td class="n ${p.flagged ? 'flag' : ''}">${p.delta === undefined ? '—' : signed(p.delta)}</td>
<td class="n">${esc(fmtDeltaCi(p.deltaCi))}</td>
<td class="n">${pct(p.agreement)}</td>
<td class="n">${score(p.meanAbsDiff)}</td>
<td class="n ${p.failedOnlyHere ? 'flag' : ''}">${p.failedOnlyHere}</td>
<td class="n">${p.compared}</td>
</tr>`;
  });
  return `<div class="card"><h3>Browser vs reference</h3>
${parityChart(parity, colors)}
<div class="scroll" tabindex="0" role="region" aria-label="Browser vs reference"><table><thead><tr><th>Run</th><th>Reference</th><th class="n">${esc(parity[0].metric)}</th><th class="n">Reference</th><th class="n">Δ</th><th class="n">95% CI (Δ)</th><th class="n">Same output</th><th class="n">Mean |Δ| per example</th><th class="n">Failed only here</th><th class="n">Compared</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
<p class="meta">The same model run somewhere else, usually natively with the same weights and dtype. A gap here is caused by the browser build (kernels, precision, tokenizer, chat template), not by the model. Flagged: |Δ| ≥ 0.05, or examples that only fail in the browser.</p></div>`;
}

interface Calibration {
  cell: CellResult;
  bins: CalibrationBin[];
  n: number;
  ece?: number;
  brier?: number;
}

/** The questions a Decisions API cell answered, and how to read an example's expected answers for them. */
function decisionQuestions(cell: CellResult): { questions: DecisionQuestion[]; expected: (e: Example) => unknown } {
  if (cell.task.type === 'decide') return { questions: cell.task.questions ?? [], expected: (e) => e.expected };
  // A classify task is asked as one choice question over the labels (see the decision adapter).
  const options = (cell.task.labels ?? []).map((label) => ({ label }));
  return {
    questions: [{ id: 'label', type: 'choice', prompt: '', options }],
    expected: (e) => (e.expected === undefined ? undefined : { label: Array.isArray(e.expected) ? e.expected[0] : e.expected }),
  };
}

/** Reliability bins for each Decisions API cell with structured results and known expected answers. */
function calibrations(cells: CellResult[], examples: Record<string, Example[]> | undefined): Calibration[] {
  const out: Calibration[] = [];
  for (const cell of cells) {
    if (cell.backend.kind !== 'decision' || (cell.task.type !== 'decide' && cell.task.type !== 'classify')) continue;
    const byId = new Map((examples?.[cell.dataset.sha256] ?? []).map((e) => [e.id, e]));
    if (!byId.size) continue;
    const { questions, expected } = decisionQuestions(cell);
    // Like the summary's aggregates: the first repeat of every attempted example.
    const items = cell.results.flatMap((r) => {
      const example = byId.get(r.exampleId);
      if (!example || r.repeat !== 1 || r.status === 'unavailable' || !r.extra?.decision) return [];
      return [{ example: { ...example, expected: expected(example) }, output: r.status === 'ok' ? r.output : undefined, extra: r.extra }];
    });
    const points = decisionConfidences(items, questions);
    if (!points.length) continue;
    const agg = aggregateDecisions(items.map((i) => ({ ...i, input: { text: '' }, score: undefined })), questions);
    out.push({ cell, bins: calibrationBins(points), n: points.length, ece: agg.ece, brier: agg.brier });
  }
  return out;
}

/** Reliability diagram: accuracy against confidence per bin, one series per Decisions API cell. */
function calibrationChart(cals: Calibration[], colors: Map<string, Series>): string {
  if (!cals.length) return '';
  const W = 560, H = 440, L = 56, R = 16, T = 16, B = 50;
  const X = (v: number) => L + v * (W - L - R);
  const Y = (v: number) => T + (1 - v) * (H - T - B);
  const maxN = Math.max(...cals.flatMap((c) => c.bins.map((b) => b.n)));
  const radius = (n: number) => 3 + 7 * Math.sqrt(n / maxN);
  let svg = `<svg class="chart compact" viewBox="0 0 ${W} ${H}" role="img" aria-label="Calibration: accuracy against confidence in ten confidence bins per Decisions API backend">`;
  for (const v of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
    svg += `<line class="gridline" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end">${v.toFixed(1)}</text>`;
    svg += `<line class="axis" x1="${X(v)}" x2="${X(v)}" y1="${H - B}" y2="${H - B + 4}"/><text x="${X(v)}" y="${H - B + 18}" text-anchor="middle">${v.toFixed(1)}</text>`;
  }
  svg += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>`;
  svg += `<line class="diag" x1="${X(0)}" y1="${Y(0)}" x2="${X(1)}" y2="${Y(1)}"/>`;
  svg += `<text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle">confidence in the chosen answer →</text>`;
  svg += `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" transform="rotate(-90 14 ${(T + H - B) / 2})">share answered right ↑</text>`;
  // Few series and all of one family: each gets its own hue here, in fixed order.
  const own = new Map(cals.map((c, i) => [c.cell.key, { ...colors.get(c.cell.key)!, color: Math.min(i, SERIES.length - 1) + 1 }]));
  for (const c of cals) {
    const s = own.get(c.cell.key)!;
    const filled = c.bins.filter((b) => b.n > 0);
    svg += `<polyline class="series" stroke="var(--s${s.color})" points="${filled.map((b) => `${X(b.confidence!).toFixed(1)},${Y(b.accuracy!).toFixed(1)}`).join(' ')}"/>`;
    for (const b of filled) {
      const tip = [
        `${pct(b.accuracy)} right`,
        s.label,
        `confidence ${b.lo.toFixed(1)}–${b.hi.toFixed(1)} (mean ${score(b.confidence)})`,
        `${b.n} answer${b.n === 1 ? '' : 's'} of ${c.n}`,
      ];
      const cx = X(b.confidence!), cy = Y(b.accuracy!);
      svg += `<circle class="pt" cx="${cx}" cy="${cy}" r="${radius(b.n).toFixed(1)}" fill="var(--s${s.color})" fill-opacity="0.85"/>`;
      svg += `<circle class="hit" cx="${cx}" cy="${cy}" r="${Math.max(10, radius(b.n) + 2).toFixed(1)}" tabindex="0" data-tip="${esc(JSON.stringify(tip))}"/>`;
    }
  }
  svg += '</svg>';
  const legend = `<ul class="legend">${cals
    .map((c) => {
      const s = own.get(c.cell.key)!;
      const stats = [c.ece !== undefined ? `ECE ${score(c.ece)}` : '', c.brier !== undefined ? `Brier ${score(c.brier)}` : '', `${c.n} answers`].filter(Boolean).join(' · ');
      return `<li><span class="key" style="background:var(--s${s.color})"></span>${esc(s.label)} <span class="meta">${esc(stats)}</span></li>`;
    })
    .join('')}<li><span class="dash"></span>perfectly calibrated</li></ul>`;
  return `<div class="card"><h3>Calibration</h3>${legend}${svg}
<p class="meta">Every answer of the Decisions API (one per question and example) is put into one of ten bins by its confidence in the chosen option. Each dot is a bin: across, the mean confidence; up, the share answered right; bigger dots hold more answers. Dots on the dashed line mean the confidence can be taken at face value; below it, the backend is overconfident. ECE is the gap to the line, weighted by answers (lower is better); Brier is the mean squared error of the probabilities (lower is better).</p></div>`;
}

function examplesTable(cells: CellResult[], colors: Map<string, Series>, primary: string, max: number): string {
  const ran = cells.filter((c) => c.summary.ok > 0);
  if (!ran.length) return '';
  const ids: string[] = [];
  for (const c of ran) for (const r of c.results) if (r.repeat === 1 && !ids.includes(r.exampleId)) ids.push(r.exampleId);
  const shown = ids.slice(0, max);
  const lookup = new Map(ran.map((c) => [c.key, new Map(c.results.filter((r) => r.repeat === 1).map((r) => [r.exampleId, r]))]));
  const head = `<th>Example</th>${ran.map((c) => `<th><span class="key" style="background:var(--s${colors.get(c.key)!.color})"></span>${esc(colors.get(c.key)!.label)}</th>`).join('')}`;
  const rows = shown.map((id) => {
    const cellsHtml = ran
      .map((c) => {
        const r = lookup.get(c.key)!.get(id);
        if (!r) return '<td>—</td>';
        if (r.status !== 'ok') return `<td><span class="status critical">${esc(r.status)}</span><span class="why">${esc(r.error ?? '')}</span></td>`;
        const out = r.output ?? '';
        // Long outputs open in a disclosure, which works with a keyboard and on touch screens.
        // Closed: a preview. Open: the whole output, unmodified (the preview is hidden).
        // Don't end the preview in the middle of a surrogate pair (an emoji, say).
        const cut = /[\uD800-\uDBFF]/.test(out[219] ?? '') ? 219 : 220;
        const shown = out.length > 220
          ? `<details class="out"><summary><span class="pv">${esc(out.slice(0, cut))}… </span><span class="more">show all</span><span class="less">show less</span></summary>${esc(out)}</details>`
          : `<div class="out">${esc(out)}</div>`;
        return `<td>${shown}<span class="sc">${esc(primary)} ${score(r.scores[primary])} · ${ms(r.timings.totalMs)}</span></td>`;
      })
      .join('');
    return `<tr><td><code>${esc(id)}</code></td>${cellsHtml}</tr>`;
  });
  return `<details><summary>Outputs for ${shown.length} of ${ids.length} examples</summary><div class="scroll" tabindex="0" role="region" aria-label="Example outputs"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div></details>`;
}

function environmentTable(cells: CellResult[]): string {
  const rows = cells.map((c) => {
    const e = c.environment;
    const gpu = e.gpu ? [e.gpu.vendor, e.gpu.architecture, e.gpu.description].filter(Boolean).join(' · ') + (e.gpu.isFallbackAdapter ? ' (fallback)' : '') : 'no WebGPU adapter';
    const comps = e.backend.details?.builtInComponents as Record<string, string> | undefined;
    return `<tr>
<td>${esc(c.key)}</td>
<td>${esc(e.browser.name)} ${esc(e.browser.version)}<span class="why">${esc(e.browser.channel ?? '')}${e.browser.headless ? ', headless' : ', headful'}${e.browser.freshness ? (e.browser.freshness.status === 'latest' ? ', latest release' : `, latest was ${esc(e.browser.freshness.latest)}`) : ''}</span></td>
<td>${esc(e.os.platform)} ${esc(e.os.release)} ${esc(e.os.arch)}</td>
<td>${esc(e.hardware.cpuModel ?? '')}<span class="why">${e.hardware.cores} cores${e.hardware.memoryBytes ? `, ${(e.hardware.memoryBytes / 2 ** 30).toFixed(0)} GiB` : ''}</span></td>
<td>${esc(gpu)}</td>
<td>${esc(e.backend.kind)}${e.backend.modelVersion ? ` ${esc(e.backend.modelVersion)}` : ''}${comps ? `<span class="why">${esc(Object.entries(comps).map(([k, v]) => `${k}: ${v}`).join(', '))}</span>` : ''}</td>
<td><details><summary>${e.flags.length} args</summary><code>${esc(e.flags.join(' '))}</code></details></td>
</tr>`;
  });
  return `<div class="scroll" tabindex="0" role="region" aria-label="Environment"><table><thead><tr><th>Cell</th><th>Browser</th><th>OS</th><th>CPU</th><th>GPU (WebGPU adapter)</th><th>Backend</th><th>Flags</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

/** Render one or more runs (e.g. from different machines) as one self-contained HTML report. */
export function renderReport(runs: RunFile[], options: ReportOptions = {}): string {
  const runIndex = new Map<CellResult, number>();
  const cells = mergeCells(runs, runIndex);
  const title = options.title ?? runs[0]?.name ?? 'web-ai-evals report';
  const multiBrowser = new Set(cells.map((c) => c.environment.browser.id)).size > 1;
  const colors = assignColors(cells, multiBrowser);
  const datasets = [...new Set(cells.map((c) => c.dataset.id))];
  const parity = computeParity(cells, { runOf: (c) => runIndex.get(c) });
  let body = `<h1>${esc(title)}</h1>
<p class="meta">${runs.map((r) => `run <code>${esc(r.runId)}</code> · ${esc(r.startedAt.slice(0, 16).replace('T', ' '))} UTC · ${esc(r.host.platform)} ${esc(r.host.cpuModel ?? '')}`).join('<br>')}</p>`;
  if (options.description) body += `<p>${esc(options.description)}</p>`;
  const stale = runs.flatMap((r) => (r.browsers ?? []).filter((b) => b.freshness && b.freshness.status !== 'latest'));
  if (stale.length) {
    body += `<div class="card"><h3 class="flag">Older browser versions</h3><ul>${stale
      .map((b) => `<li>${esc(b.id)} ${esc(b.version ?? '')}: the latest release of this channel was ${esc(b.freshness!.latest)} on ${esc(b.freshness!.checkedAt.slice(0, 10))}${b.skipped ? ' (skipped)' : ''}.</li>`)
      .join('')}</ul><p class="meta">Built-in models change with browser releases. Re-run on the latest version for current numbers.</p></div>`;
  }
  const notes = runs.flatMap((r) => r.notes ?? []);
  if (notes.length) body += `<ul>${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;

  for (const id of datasets) {
    const dc = cells.filter((c) => c.dataset.id === id);
    const primary = dc[0].scorers[0];
    const d = dc[0].dataset;
    body += `<h2>${esc(id)}</h2>
<p class="meta">task <code>${esc(dc[0].task.type)}</code> · ${d.examples} examples · primary metric <code>${esc(primary)}</code>${d.license ? ` · data license ${esc(d.license)}` : ''} · sha256 ${esc(d.sha256.slice(0, 12))}</p>
<div class="card">${scatter(dc, colors, primary)}</div>
<div class="card">${summaryTable(dc, colors, parity.filter((p) => p.dataset === id), id)}
<p class="meta">Scores are means over all attempted examples; errors and timeouts count as 0. Ranges under scores are 95% confidence intervals clustered by example (Wilson for binary 0/1 scores, 2,000-resample bootstrap otherwise; repeats are averaged per example first). <em>vs best</em> (or <em>vs best local</em> when a cloud API is included) is the paired difference against the top-scoring (non-cloud) cell with a 95% paired bootstrap CI (<em>tie</em> when the interval includes 0). TTFT, latency and tokens/s are over warm examples (hover for 95% median CIs and token-count basis).</p></div>
${calibrationChart(calibrations(dc, options.examples), colors)}
${parityTable(parity.filter((p) => p.dataset === id), colors)}
${examplesTable(dc, colors, primary, options.maxExamples ?? 60)}`;
  }
  body += `<h2>Environment</h2>${environmentTable(cells)}`;
  body += `<p class="meta">Generated by ${esc(runs[0]?.tool.name ?? 'web-ai-evals')} ${esc(runs[0]?.tool.version ?? '')}.</p>`;
  return page(title, body);
}

/** Render a run diff (e.g. yesterday's nightly vs today's, or Chrome Stable vs Canary). */
export function renderDiff(diff: RunDiff, options: { title?: string } = {}): string {
  const title = options.title ?? 'web-ai-evals diff';
  let body = `<h1>${esc(title)}</h1>
<p class="meta">before <code>${esc(diff.before.runId)}</code> (${esc(diff.before.startedAt.slice(0, 16))}) → after <code>${esc(diff.after.runId)}</code> (${esc(diff.after.startedAt.slice(0, 16))})</p>`;
  body += diff.flags.length
    ? `<div class="card"><h3 class="flag">${diff.flags.length} change${diff.flags.length === 1 ? '' : 's'} need attention</h3><ul>${diff.flags.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`
    : '<div class="card"><h3>No flagged changes</h3></div>';
  for (const c of diff.cells) {
    body += `<h2>${esc(c.key)}</h2>`;
    if (c.envChanges.length) {
      body += `<h3>Environment</h3><div class="scroll"><table><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>${c.envChanges
        .map((e) => `<tr><td>${esc(e.field)}</td><td><code>${esc(JSON.stringify(e.before))}</code></td><td><code>${esc(JSON.stringify(e.after))}</code></td></tr>`)
        .join('')}</tbody></table></div>`;
    }
    body += `<h3>Metrics</h3><div class="scroll" tabindex="0" role="region" aria-label="${esc(c.key)} metrics"><table><thead><tr><th>Metric</th><th class="n">Before</th><th class="n">After</th><th class="n">Change</th><th class="n">95% CI (Δ)</th></tr></thead><tbody>
${c.scores
  .map((s) => {
    const lowerBetter = /\.(mae|brier|ece|invalidLabelRate)$/.test(s.metric);
    const bounded = s.before >= 0 && s.before <= 1 && s.after >= 0 && s.after <= 1;
    const cls = !s.flagged ? '' : !bounded && !lowerBetter ? 'flag' : (lowerBetter ? s.delta < 0 : s.delta > 0) ? 'up' : 'flag';
    return `<tr><td>${esc(s.metric)}</td><td class="n">${score(s.before)}</td><td class="n">${score(s.after)}</td><td class="n ${cls}">${signed(s.delta)}</td><td class="n">${s.ci ? `${esc(fmtDeltaCi(s.ci))}${s.significant === true ? '<span class="ci">excludes 0</span>' : s.significant === false ? '<span class="ci">includes 0</span>' : ''}` : '—'}</td></tr>`;
  })
  .join('')}
${c.latency.map((l) => `<tr><td>${esc(l.metric)}</td><td class="n">${l.metric.startsWith('tokens') ? num(l.before) : ms(l.before)}</td><td class="n">${l.metric.startsWith('tokens') ? num(l.after) : ms(l.after)}</td><td class="n ${l.flagged ? 'flag' : ''}">${l.ratio ? `×${l.ratio.toFixed(2)}` : '—'}</td><td class="n">—</td></tr>`).join('')}
</tbody></table></div>`;
    if (c.changedOutputs.length) {
      const compared = comparedOutputs(c);
      body += `<details><summary>${c.changedOutputs.length} of ${compared} outputs changed (${pct(c.changedOutputs.length / Math.max(1, compared))})</summary><div class="scroll"><table><thead><tr><th>Example</th><th>Before</th><th>After</th></tr></thead><tbody>${c.changedOutputs
        .slice(0, 100)
        .map((o) => `<tr><td><code>${esc(o.exampleId)}</code></td><td class="out">${esc(o.before ?? '')}</td><td class="out">${esc(o.after ?? '')}</td></tr>`)
        .join('')}</tbody></table></div></details>`;
    }
  }
  if (diff.onlyBefore.length || diff.onlyAfter.length) {
    body += `<h2>Unmatched cells</h2><p>Only before: ${esc(diff.onlyBefore.join(', ') || 'none')}<br>Only after: ${esc(diff.onlyAfter.join(', ') || 'none')}</p>`;
  }
  return page(title, body);
}
