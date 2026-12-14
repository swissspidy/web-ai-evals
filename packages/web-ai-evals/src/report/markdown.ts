import { computeParity, type RunFile } from '../core/index.js';
import { comparedOutputs, type RunDiff } from './diff.js';
import { cellStatus, cellTokensPerSecond, ms, modelLabel, num, pct, score, signed } from './format.js';

/** Escape a value for a Markdown table cell. */
const cell = (v: unknown) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Compact Markdown summary, e.g. for $GITHUB_STEP_SUMMARY. */
export function renderMarkdown(runs: RunFile[]): string {
  const cells = runs.flatMap((r) => r.cells);
  const runOf = new Map(runs.flatMap((r, i) => r.cells.map((c) => [c, i] as const)));
  const parityAll = computeParity(cells, { runOf: (c) => runOf.get(c) });
  const lines: string[] = [`# ${runs[0]?.name ?? 'web-ai-evals'}`, ''];
  for (const b of runs.flatMap((r) => r.browsers ?? [])) {
    if (b.freshness && b.freshness.status !== 'latest') lines.push(`> ⚠️ ${b.id} ${b.version ?? ''} is behind the channel's latest release (${b.freshness.latest})${b.skipped ? ' and was skipped' : ''}.`, '');
  }
  // Run notes: skipped browsers, corrections and the like.
  for (const n of runs.flatMap((r) => r.notes ?? [])) lines.push(`> ${n.replace(/\r?\n/g, ' ')}`, '');
  for (const id of [...new Set(cells.map((c) => c.dataset.id))]) {
    const dc = cells.filter((c) => c.dataset.id === id);
    const primary = dc[0].scorers[0];
    lines.push(`## ${id}`, '', `| Backend | Model | Browser | Status | ${cell(primary)} | TTFT p50 | Latency p50 | Tokens/s p50 |`, '|---|---|---|---|---:|---:|---:|---:|');
    for (const c of dc) {
      lines.push(
        `| ${cell(c.backend.id)} | ${cell(modelLabel(c))} | ${cell(`${c.environment.browser.id} ${c.environment.browser.version}`)} | ${cell(cellStatus(c).label)} | ${score(c.summary.scores[primary])} | ${ms(c.summary.ttftMs?.p50)} | ${ms(c.summary.warm?.totalMs?.p50 ?? c.summary.totalMs?.p50)} | ${num(cellTokensPerSecond(c))} |`,
      );
    }
    lines.push('');
    const parity = parityAll.filter((p) => p.dataset === id);
    if (parity.length) {
      lines.push(`**Browser vs reference** (${cell(parity[0].metric)})`, '', '| Run | Reference | Δ | Same output | Failed only here |', '|---|---|---:|---:|---:|');
      for (const p of parity) {
        lines.push(`| ${cell(p.key)} | ${cell(p.reference)} | ${p.delta === undefined ? '—' : signed(p.delta)}${p.flagged ? ' ⚠️' : ''} | ${pct(p.agreement)} | ${p.failedOnlyHere} |`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

export function renderDiffMarkdown(diff: RunDiff): string {
  const lines = [`# Diff ${diff.before.runId} → ${diff.after.runId}`, ''];
  if (!diff.flags.length) lines.push('No flagged changes.', '');
  else lines.push(`**${diff.flags.length} flagged change(s):**`, '', ...diff.flags.map((f) => `- ${f}`), '');
  for (const c of diff.cells) {
    const changed = c.scores.filter((s) => s.delta !== 0);
    if (!c.flags.length && !changed.length && !c.changedOutputs.length) continue;
    const b = c.before.environment;
    const a = c.after.environment;
    lines.push(`### ${c.key}`, '',
      `- browser: ${b.browser.version} → ${a.browser.version}; model: ${b.backend.model ?? '?'} ${b.backend.modelVersion ?? ''} → ${a.backend.model ?? '?'} ${a.backend.modelVersion ?? ''}`, ...c.scores.map((s) => `- ${s.metric}: ${score(s.before)} → ${score(s.after)} (${signed(s.delta)})`), `- outputs changed: ${c.changedOutputs.length}/${comparedOutputs(c)}`, '');
  }
  if (diff.onlyBefore.length || diff.onlyAfter.length) {
    lines.push('### Unmatched cells', '', `- only before: ${diff.onlyBefore.join(', ') || 'none'}`, `- only after: ${diff.onlyAfter.join(', ') || 'none'}`, '');
  }
  return lines.join('\n');
}
