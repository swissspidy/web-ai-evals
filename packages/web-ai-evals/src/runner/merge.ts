import type { RunFile } from '../core/index.js';

export interface MergeOptions {
  /** Called with a warning, e.g. when the runs come from different machines. */
  warn?: (msg: string) => void;
}

const machine = (run: RunFile) =>
  [run.host.platform, run.host.arch, run.host.cpuModel ?? '?', `${run.host.cores} cores`, `${Math.round(run.host.memoryBytes / 2 ** 30)} GB`].join(' / ');

/**
 * Fold later runs into the first: a cell with the same key (`suite/backend/browser`) replaces
 * the earlier one in place, new cells are appended, browsers are merged by id and notes are
 * kept once. The result keeps the first run's id and host, so one report can grow from runs
 * made at different times on the same machine.
 */
export function mergeRuns(runs: RunFile[], options: MergeOptions = {}): RunFile {
  const [base, ...rest] = runs;
  if (!base) throw new Error('nothing to merge');
  const merged: RunFile = {
    ...base,
    cells: [...base.cells],
    browsers: base.browsers ? [...base.browsers] : undefined,
    notes: base.notes ? [...base.notes] : undefined,
  };
  for (const run of rest) {
    if (machine(run) !== machine(base)) {
      options.warn?.(`${run.runId} ran on ${machine(run)}, not ${machine(base)}: its numbers are not comparable`);
    }
    for (const cell of run.cells) {
      const i = merged.cells.findIndex((c) => c.key === cell.key);
      if (i >= 0) merged.cells[i] = cell;
      else merged.cells.push(cell);
      // Drop any earlier carried-forward retry note for a cell replaced by this run;
      // if this run also carries one, the loop below adds the newer note.
      const prefix = `kept previous result for ${cell.key} (`;
      if (merged.notes?.some((n) => n.startsWith(prefix))) {
        const next = merged.notes.filter((n) => !n.startsWith(prefix));
        merged.notes = next.length ? next : undefined;
      }
    }
    for (const browser of run.browsers ?? []) {
      merged.browsers ??= [];
      const i = merged.browsers.findIndex((b) => b.id === browser.id);
      if (i >= 0) merged.browsers[i] = browser;
      else merged.browsers.push(browser);
    }
    for (const note of run.notes ?? []) {
      merged.notes ??= [];
      if (!merged.notes.includes(note)) merged.notes.push(note);
    }
    if (run.startedAt < merged.startedAt) merged.startedAt = run.startedAt;
    if (run.finishedAt > merged.finishedAt) merged.finishedAt = run.finishedAt;
  }
  return merged;
}
