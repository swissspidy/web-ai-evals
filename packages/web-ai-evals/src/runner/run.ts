import {
  parseJsonl,
  resolveInput,
  resolveTask,
  SCHEMA_VERSION,
  supportsTask,
  type BackendSpec,
  type CellResult,
  type DatasetRef,
  type Example,
  type ExampleResult,
  type LoadReport,
  type RunBrowser,
  type RunFile,
} from '../core/index.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveConfig, type EvalConfig, type ResolvedConfig, type SuiteConfig } from './config.js';
import { checkFreshness, describeFreshness } from './freshness.js';
import { builtInCpuFallbackWarning, hostInfo } from './host.js';
import { scoreResults, summarize } from './scoring.js';
import { startRuntimeServer } from './server.js';
import { isNative, NATIVE_RUNTIMES, NativeSession } from './native.js';
import { BrowserSession, type EvalSession } from './session.js';
import { TOOL } from './version.js';

export interface RunFilter {
  browsers?: string[];
  backends?: string[];
  suites?: string[];
  limit?: number;
}

export interface LoadedSuite {
  suite: SuiteConfig;
  ref: DatasetRef;
  examples: Example[];
  byId: Map<string, Example>;
}

export async function loadSuite(suite: SuiteConfig, baseDir: string, limit?: number): Promise<LoadedSuite> {
  const inline = Array.isArray(suite.dataset);
  const file = inline ? undefined : path.resolve(baseDir, suite.dataset as string);
  // Inline examples go through the same validation as a JSONL file.
  const text = inline ? (suite.dataset as Example[]).map((e) => JSON.stringify(e)).join('\n') : await readFile(file!, 'utf8');
  let examples = parseJsonl(text, inline ? `suite ${suite.id}` : (suite.dataset as string));
  const max = limit ?? suite.limit;
  if (max !== undefined) examples = examples.slice(0, max);
  return {
    suite,
    examples,
    byId: new Map(examples.map((e) => [e.id, e])),
    ref: {
      id: suite.id,
      path: file ? path.relative(process.cwd(), file) : undefined,
      sha256: createHash('sha256').update(text).digest('hex'),
      examples: examples.length,
      license: suite.license,
    },
  };
}

/**
 * The dataset examples behind stored runs, keyed by dataset sha256, for report
 * charts that need the expected answers (the calibration chart). Reads each
 * cell's dataset file (its path is relative to `baseDir`, the directory the run
 * was started from) and keeps it only when its contents still match the run.
 */
export async function loadRunExamples(runs: RunFile[], baseDir = process.cwd()): Promise<Record<string, Example[]>> {
  const out: Record<string, Example[]> = {};
  const tried = new Set<string>();
  for (const cell of runs.flatMap((r) => r.cells)) {
    const { path: file, sha256 } = cell.dataset;
    if (!file || out[sha256] || tried.has(`${sha256}:${file}`)) continue;
    tried.add(`${sha256}:${file}`);
    try {
      const text = await readFile(path.resolve(baseDir, file), 'utf8');
      if (createHash('sha256').update(text).digest('hex') === sha256) out[sha256] = parseJsonl(text, file);
    } catch {
      /* missing or invalid dataset: the report leaves out what needs it */
    }
  }
  return out;
}

function backendsFor(config: ResolvedConfig, suite: SuiteConfig, filter: RunFilter): BackendSpec[] {
  let list = suite.backends ? config.backends.filter((b) => suite.backends!.includes(b.id)) : config.backends;
  if (filter.backends?.length) list = list.filter((b) => filter.backends!.includes(b.id));
  return list;
}

function placeholderResults(examples: Example[], status: ExampleResult['status'], error?: string): ExampleResult[] {
  return examples.map((e) => ({ exampleId: e.id, phase: 'warm', repeat: 1, status, error, attempts: 0, timings: { totalMs: 0 }, scores: {} }));
}

export interface RunEvalsOptions {
  filter?: RunFilter;
  log?: (msg: string) => void;
  /** Called after each cell with the partial run file (already written to disk). */
  onCell?: (cell: CellResult, run: RunFile) => void;
  /**
   * Continue an interrupted run: keep its cells (except ones damaged by a browser
   * crash) and only run the missing ones. Results go to the same file.
   */
  resume?: {
    run: RunFile;
    file: string;
    /**
     * Also run again, in place, cells the run already has that match the filter: 'failed'
     * (the model did not load, no example ran, or the cell no longer matches the config's
     * dataset, task or backend settings) or 'all'. Without it only missing cells run.
     */
    retry?: 'failed' | 'all';
  };
}

const BROWSER_GONE = /Target page, context or browser has been closed|Browser has been closed|browser has disconnected/i;
/**
 * Built-in generative APIs whose sessions hold a per-instance sampling seed in Chrome and Edge
 * (`LanguageModel.clone()` and repeated `Summarizer.summarize()` calls reproduce identical
 * outputs within one `create()`). Reloading between repeats draws a fresh seed per pass.
 */
const FRESH_SESSION_PER_REPEAT = new Set(['prompt-api', 'summarizer', 'writer', 'rewriter']);

/** A cell from an interrupted run is reusable unless the browser died under it. */
function reusable(cell: CellResult): boolean {
  return !cell.results.some((r) => BROWSER_GONE.test(r.error ?? '')) && !BROWSER_GONE.test(cell.load.error ?? '');
}

/** A cell that produced nothing to compare: the model did not load, or no example ran. */
export function cellFailed(cell: CellResult): boolean {
  return cell.load.status !== 'ok' || !cell.results.some((r) => r.status === 'ok');
}

/** Whether a stored cell is inside a run filter (by its suite, backend and browser ids, which may contain slashes). */
export function cellSelected(cell: CellResult, filter: RunFilter): boolean {
  const suite = cell.dataset.id;
  const backend = cell.backend.id;
  const browser = cell.environment.browser.id;
  return (
    (!filter.suites?.length || filter.suites.includes(suite)) &&
    (!filter.backends?.length || filter.backends.includes(backend)) &&
    (!filter.browsers?.length || filter.browsers.includes(browser))
  );
}

/** JSON with sorted keys, so equal settings compare equal whatever order they were written in. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

/** The settings of a backend that change its results (not its id or browser filter). */
const specSettings = (b: BackendSpec) =>
  canonical({ kind: b.kind, model: b.model, device: b.device, dtype: b.dtype, options: b.options, generation: b.generation, runtime: b.runtime ?? 'browser' });

/**
 * Why a stored cell no longer matches what the config would run now (a different dataset,
 * number of examples, prompt, task settings or backend settings), or undefined if it still does.
 */
export function cellStale(cell: CellResult, loaded: LoadedSuite | undefined, spec: BackendSpec | undefined, expectedRepeats?: number): string | undefined {
  if (loaded && loaded.ref.sha256 !== cell.dataset.sha256) return 'the dataset changed';
  if (loaded && loaded.ref.examples !== cell.dataset.examples) return `${cell.dataset.examples} examples, the config has ${loaded.ref.examples}`;
  if (loaded) {
    const expected = resolveTask(loaded.suite.task);
    if (canonical(expected) !== canonical(cell.task)) {
      const { prompt: _ep, ...eRest } = expected;
      const { prompt: _cp, ...cRest } = cell.task;
      if (canonical(eRest) === canonical(cRest)) {
        return cell.task.prompt === undefined ? 'the prompt was not recorded' : 'the prompt changed';
      }
      return 'the task settings changed';
    }
  }
  if (spec && specSettings(spec) !== specSettings(cell.backend)) return 'the backend settings changed';
  if (expectedRepeats !== undefined && cell.load.status === 'ok' && cell.results.length > 0) {
    const got = new Set(cell.results.map((r) => r.repeat)).size;
    if (got !== expectedRepeats) return `${got} repeat(s), the config has ${expectedRepeats}`;
  }
  return undefined;
}

/**
 * Run a config. Writes `<outDir>/<runId>.json` after every cell. A config that
 * wasn't resolved yet (e.g. straight from defineConfig()) resolves against the
 * current directory.
 */
export async function runEvals(input: EvalConfig | ResolvedConfig, options: RunEvalsOptions = {}): Promise<{ run: RunFile; file: string }> {
  const config = 'resolved' in input && input.resolved ? input : resolveConfig(input, process.cwd());
  const log = options.log ?? ((m: string) => console.error(m));
  const filter = options.filter ?? {};
  const suites = await Promise.all(
    config.suites.filter((s) => !filter.suites?.length || filter.suites.includes(s.id)).map((s) => loadSuite(s, config.baseDir, filter.limit)),
  );
  const browsers = config.browsers.filter((b) => !filter.browsers?.length || filter.browsers.includes(b.id));
  if (!suites.length) throw new Error('no suites selected');
  // Native backends run once per runtime, in a child process, under the browser id "node" or "bun".
  const nativeRuntimes = NATIVE_RUNTIMES.filter(
    (rt) => (!filter.browsers?.length || filter.browsers.includes(rt)) && suites.some((s) => backendsFor(config, s.suite, filter).some((b) => b.runtime === rt)),
  );
  const nativeWork = nativeRuntimes.length > 0;
  if (!browsers.length && !nativeWork) throw new Error('no browsers selected');

  const startedAt = new Date();
  const runId = `${startedAt.toISOString().replace(/[:.]/g, '-').slice(0, 19)}-${randomUUID().slice(0, 6)}`;
  const run: RunFile = options.resume
    ? { ...options.resume.run, cells: options.resume.run.cells.filter(reusable) }
    : {
        schemaVersion: SCHEMA_VERSION,
        runId,
        name: config.name,
        startedAt: startedAt.toISOString(),
        finishedAt: startedAt.toISOString(),
        tool: TOOL,
        host: hostInfo(),
        cells: [],
        notes: config.notes,
      };
  // Cells to run again keep their place (and their old result, should the retry produce none)
  // until the new result replaces them.
  const retry = options.resume?.retry;
  const stale = new Map<string, string>();
  const verified = new Set<string>();
  for (const c of run.cells) {
    if (!cellSelected(c, filter)) continue;
    const loaded = suites.find((s) => s.suite.id === c.dataset.id);
    const spec = loaded && backendsFor(config, loaded.suite, filter).find((b) => b.id === c.backend.id);
    const why = cellStale(c, loaded, spec, spec ? (spec.repeats ?? config.run.repeats) : undefined);
    if (why) stale.set(c.key, why);
    else if (loaded && spec) verified.add(c.key);
  }
  const redo = new Set(
    retry ? run.cells.filter((c) => cellSelected(c, filter) && (retry === 'all' || cellFailed(c) || stale.has(c.key))).map((c) => c.key) : [],
  );
  if (stale.size && !retry) {
    log(`warning: ${stale.size} cells no longer match the config and are kept as they are (--retry runs them again):`);
    for (const [key, why] of stale) log(`  ${key}: ${why}`);
  } else if (stale.size) {
    for (const [key, why] of stale) log(`running ${key} again: ${why}`);
  }
  const done = new Set(run.cells.map((c) => c.key).filter((k) => !redo.has(k)));
  const keptNotePrefix = (key: string) => `kept previous result for ${key} (`;
  const clearKeptNote = (key: string) => {
    const prefix = keptNotePrefix(key);
    if (!run.notes?.some((n) => n.startsWith(prefix))) return;
    const next = run.notes.filter((n) => !n.startsWith(prefix));
    run.notes = next.length ? next : undefined;
  };
  for (const c of run.cells) {
    if (verified.has(c.key) && !cellFailed(c)) clearKeptNote(c.key);
  }
  const ran = new Set<string>();
  const record = (cell: CellResult): CellResult => {
    const i = run.cells.findIndex((c) => c.key === cell.key);
    // Under --retry, keep a previously usable measurement if the retry produced none
    // (e.g. a transient load failure on a stale cell), so good data is not overwritten.
    if (i >= 0 && retry === 'failed' && !cellFailed(run.cells[i]) && cellFailed(cell)) {
      const detail = (cell.load.error ?? cell.load.status).split('\n')[0];
      const note = `${keptNotePrefix(cell.key)}retry produced no ok examples: ${detail})`;
      log(`warning: ${note}`);
      clearKeptNote(cell.key);
      run.notes = [...(run.notes ?? []), note];
      ran.add(cell.key);
      return run.cells[i];
    }
    clearKeptNote(cell.key);
    if (i >= 0) run.cells[i] = cell;
    else run.cells.push(cell);
    run.tool = TOOL;
    ran.add(cell.key);
    return cell;
  };
  if (options.resume) log(`resuming ${run.runId}: ${done.size} cells kept${redo.size ? `, ${redo.size} to run again` : ''}`);
  await mkdir(config.run.outDir, { recursive: true });
  const file = options.resume?.file ?? path.join(config.run.outDir, `${runId}.json`);
  const save = async () => {
    run.finishedAt = new Date().toISOString();
    const tmp = `${file}.tmp.${process.pid}`;
    await writeFile(tmp, JSON.stringify(run, null, 2));
    await rename(tmp, file);
  };

  const server = await startRuntimeServer(config.run.port);
  try {
    // One browser at a time, one backend at a time: no GPU contention between measurements.
    for (const browser of browsers) {
      // When resuming, a browser whose cells are all kept is not launched at all.
      // Pairs a backend can't run at all (e.g. the Translator on summaries) produce no cell on purpose.
      const wanted = suites.flatMap((loaded) =>
        backendsFor(config, loaded.suite, filter)
          .filter((b) => !isNative(b) && (!b.browsers || b.browsers.includes(browser.id)) && supportsTask(b.kind, loaded.suite.task.type))
          .map((spec) => `${loaded.suite.id}/${spec.id}/${browser.id}`),
      );
      if (!wanted.length) continue;
      if (options.resume && wanted.every((k) => done.has(k))) {
        log(`${browser.id}: nothing to run`);
        continue;
      }
      const open = () => BrowserSession.open({ browser, profilesDir: config.run.profilesDir, serverUrl: server.url, log });
      log(`launching ${browser.id} (${browser.channel}${browser.headless ? ', headless' : ''})`);
      let session: BrowserSession;
      const entry: RunBrowser = { id: browser.id, channel: browser.channel };
      const previous = run.browsers?.findIndex((b) => b.id === browser.id) ?? -1;
      run.browsers = [...(run.browsers ?? [])];
      if (previous >= 0) run.browsers[previous] = entry;
      else run.browsers.push(entry);
      // An earlier attempt's notes about this browser (failed launch, skipped) no longer apply.
      if (run.notes) run.notes = run.notes.filter((n) => !n.startsWith(`browser ${browser.id} `));
      try {
        session = await open();
      } catch (err) {
        log(`could not launch ${browser.id}: ${(err as Error).message.split('\n')[0]}`);
        entry.skipped = `failed to launch: ${(err as Error).message.split('\n')[0]}`;
        run.notes = [...(run.notes ?? []), `browser ${browser.id} failed to launch: ${(err as Error).message.split('\n')[0]}`];
        continue;
      }
      entry.version = session.browser.version;
      // Cells kept from an earlier run of this browser ran on the version recorded then.
      const before = options.resume?.run.browsers?.find((b) => b.id === browser.id)?.version;
      if (before && before !== entry.version && run.cells.some((c) => c.key.endsWith(`/${browser.id}`) && done.has(c.key))) {
        const note = `${browser.id} was updated from ${before} to ${entry.version} between runs: its cells ran on either version (see each cell's environment)`;
        log(`warning: ${note}`);
        run.notes = [...(run.notes ?? []), note];
      }
      if (config.run.checkLatest || config.run.requireLatest) {
        session.freshness = await checkFreshness(browser.channel, session.browser.version);
        entry.freshness = session.freshness;
        if (session.freshness) {
          const line = describeFreshness(browser.id, session.browser.version, session.freshness);
          log(session.freshness.status === 'latest' ? line : `warning: ${line}; update it for current numbers`);
          if (config.run.requireLatest && session.freshness.status === 'behind-major') {
            entry.skipped = `${line} (requireLatest)`;
            run.notes = [...(run.notes ?? []), `browser ${browser.id} skipped: ${entry.skipped}`];
            await session.close();
            continue;
          }
        }
      }
      // A backend that failed to load (timeout or error) in this browser is not retried for
      // every suite: later cells reuse the failure instead of waiting out the load timeout again.
      const failedLoads = new Map<string, LoadReport>();
      // The cells this browser has to run, to tell whether a failed relaunch left any out.
      const todo = wanted;
      try {
        browserCells: for (const loaded of suites) {
          for (const spec of backendsFor(config, loaded.suite, filter).filter((b) => !isNative(b) && (!b.browsers || b.browsers.includes(browser.id)))) {
            if (done.has(`${loaded.suite.id}/${spec.id}/${browser.id}`)) continue;
            let cell: CellResult | undefined;
            for (let attempt = 1; ; attempt++) {
              try {
                cell = await runCell(session, config, loaded, spec, log, failedLoads.get(spec.id));
                if (cell && session.alive && reusable(cell) && (cell.load.status === 'timeout' || cell.load.status === 'error') && !failedLoads.has(spec.id)) {
                  failedLoads.set(spec.id, cell.load);
                }
              } catch (err) {
                cell = undefined;
                log(`cell failed: ${(err as Error).message.split('\n')[0]}`);
              }
              // If the browser died under the cell, relaunch it and run the cell again once.
              const crashed = !session.alive || (cell !== undefined && !reusable(cell));
              if (!crashed || attempt > 1) break;
              log(`${browser.id} crashed, relaunching`);
              await session.close();
              try {
                const freshness = session.freshness;
                session = await open();
                session.freshness = freshness;
              } catch (err) {
                // e.g. the crashed process still holds the profile lock: skip the rest of this
                // browser, keep what was measured, and move on to the next browser.
                const msg = (err as Error).message.split('\n')[0];
                log(`could not relaunch ${browser.id}: ${msg}`);
                run.notes = [...(run.notes ?? []), `browser ${browser.id} failed to relaunch after a crash: ${msg}`];
                if (cell && reusable(cell)) record(cell);
                // If cells are now missing, report it like a failed launch (the CLI exits 4).
                if (todo.some((k) => !done.has(k) && !ran.has(k))) entry.skipped = `failed to launch after a crash: ${msg}`;
                await save();
                break browserCells;
              }
            }
            if (!cell) continue;
            const recorded = record(cell);
            if (recorded.load.status === 'ok') {
              const components = recorded.environment.backend.details?.builtInComponents as Record<string, string> | undefined;
              const cpuWarn = builtInCpuFallbackWarning(components, {
                webgpu: recorded.environment.webgpu,
                isFallbackAdapter: recorded.environment.gpu?.isFallbackAdapter,
                flags: recorded.environment.flags,
              });
              if (cpuWarn) {
                const note = `browser ${browser.id} ${cpuWarn}`;
                if (!run.notes?.includes(note)) {
                  log(`warning: ${note}`);
                  run.notes = [...(run.notes ?? []), note];
                }
              }
            }
            await save();
            options.onCell?.(recorded, run);
          }
        }
      } finally {
        await session.close();
      }
    }
    for (const runtime of nativeRuntimes) {
      const wanted = suites.flatMap((loaded) =>
        backendsFor(config, loaded.suite, filter)
          .filter((b) => b.runtime === runtime && supportsTask(b.kind, loaded.suite.task.type))
          .map((spec) => `${loaded.suite.id}/${spec.id}/${runtime}`),
      );
      if (!wanted.length) continue;
      if (options.resume && wanted.every((k) => done.has(k))) {
        log(`${runtime}: nothing to run`);
        continue;
      }
      log(`running native backends in ${runtime}`);
      const session = new NativeSession(log, runtime);
      try {
        for (const loaded of suites) {
          for (const spec of backendsFor(config, loaded.suite, filter).filter((b) => b.runtime === runtime)) {
            if (done.has(`${loaded.suite.id}/${spec.id}/${runtime}`)) continue;
            let cell: CellResult | undefined;
            try {
              cell = await runCell(session, config, loaded, spec, log);
            } catch (err) {
              log(`cell failed: ${(err as Error).message.split('\n')[0]}`);
            }
            if (!cell) continue;
            const recorded = record(cell);
            await save();
            options.onCell?.(recorded, run);
          }
        }
      } finally {
        await session.close();
      }
    }
  } finally {
    await server.close();
  }
  await save();
  return { run, file };
}

export async function runCell(
  session: EvalSession,
  config: ResolvedConfig,
  loaded: LoadedSuite,
  spec: BackendSpec,
  log: (msg: string) => void,
  previousFailure?: LoadReport,
): Promise<CellResult | undefined> {
  const { suite, examples, byId } = loaded;
  const task = resolveTask(suite.task);
  const key = `${suite.id}/${spec.id}/${session.id}`;
  // A task API that cannot do this task at all (e.g. Translator on summarization) is not a result.
  const pre = await session.availability(spec, task);
  if (pre.availability === 'unavailable' && pre.reason?.includes('does not support task')) {
    log(`- ${key}: skipped (${pre.reason})`);
    return undefined;
  }
  const opts = config.run;
  const repeats = spec.repeats ?? opts.repeats;
  log(`▶ ${key}: ${examples.length} examples${repeats > 1 ? ` × ${repeats} repeats` : ''}`);

  const load: LoadReport = previousFailure
    ? { ...previousFailure, error: `${previousFailure.error ?? previousFailure.status} (from an earlier load in this browser)` }
    : await session.load(spec, task, { timeoutMs: opts.loadTimeoutMs });
  let results: ExampleResult[];
  if (load.status !== 'ok') {
    results = placeholderResults(examples, load.status === 'unavailable' ? 'unavailable' : 'error', load.error);
  } else {
    results = [];
    const request = (e: Example) => ({ exampleId: e.id, task, input: resolveInput(e, task), generation: spec.generation });
    for (const e of examples.slice(0, opts.warmup)) await session.run(request(e), { timeoutMs: opts.timeoutMs });
    let first = opts.warmup === 0;
    for (let repeat = 1; repeat <= repeats; repeat++) {
      if (repeat > 1 && FRESH_SESSION_PER_REPEAT.has(spec.kind)) {
        await session.unload();
        const again = await session.load(spec, task, { timeoutMs: opts.loadTimeoutMs });
        if (again.status !== 'ok') {
          throw new Error(`failed to recreate ${spec.id} session for repeat ${repeat}: ${again.error ?? again.status}`);
        }
      }
      for (const [i, e] of examples.entries()) {
        const res = await session.run(request(e), { timeoutMs: opts.timeoutMs, retries: opts.retries });
        results.push({
          exampleId: e.id,
          phase: first ? 'cold' : 'warm',
          repeat,
          status: res.status,
          output: res.output,
          error: res.error,
          attempts: res.attempts,
          timings: res.timings,
          memory: res.memory,
          scores: {},
          extra: res.extra,
        });
        first = false;
        if ((i + 1) % 10 === 0 || i === examples.length - 1) log(`  ${key}: ${i + 1}/${examples.length} (repeat ${repeat})`);
      }
    }
    if (opts.coldStarts > 0 && examples.length) {
      load.coldStarts = [];
      for (let i = 0; i < opts.coldStarts; i++) {
        await session.unload();
        await session.resetPage();
        const again = await session.load(spec, task, { timeoutMs: opts.loadTimeoutMs });
        if (again.status !== 'ok') break;
        const res = await session.run(request(examples[0]), { timeoutMs: opts.timeoutMs });
        load.coldStarts.push({ loadMs: again.loadMs ?? NaN, firstTtftMs: res.timings.ttftMs, firstTotalMs: res.timings.totalMs });
      }
    }
  }

  const environment = await session.environment(spec, load.model);
  await session.unload();
  await scoreResults(results, byId, task, suite.scorers);
  const summary = summarize(results, byId, task, suite.scorers);
  const primary = suite.scorers[0].name;
  const primaryCi = summary.scoreCIs?.[primary];
  const ttft = summary.warm?.ttftMs ?? summary.ttftMs;
  log(
    `✔ ${key}: ${summary.ok}/${summary.total} ok` +
      (summary.scores[primary] !== undefined
        ? `, ${primary}=${summary.scores[primary].toFixed(3)}${primaryCi ? ` [${primaryCi.low.toFixed(3)}–${primaryCi.high.toFixed(3)}]` : ''}`
        : '') +
      (ttft ? `, ttft p50=${ttft.p50.toFixed(0)} ms` : '') +
      (load.status !== 'ok' ? ` (${load.status}: ${load.error ?? ''})` : ''),
  );
  return {
    key,
    dataset: loaded.ref,
    task,
    backend: spec,
    environment,
    load,
    results,
    summary,
    scorers: suite.scorers.map((s) => s.name),
  };
}

/** Re-score a stored run with the scorers from a config (no browser needed). */
export async function rescoreRun(run: RunFile, config: ResolvedConfig): Promise<RunFile> {
  // A suite's dataset is read once, however many cells (backends, browsers) used it.
  const suites = new Map<string, LoadedSuite>();
  for (const cell of run.cells) {
    const suite = config.suites.find((s) => s.id === cell.dataset.id);
    if (!suite) continue;
    let loaded = suites.get(suite.id);
    if (!loaded) {
      // Not limited: the run may have used a different --limit than the config's.
      loaded = await loadSuite({ ...suite, limit: undefined }, config.baseDir);
      suites.set(suite.id, loaded);
    }
    if (loaded.ref.sha256 !== cell.dataset.sha256) {
      console.error(`warning: dataset ${suite.id} changed since the run (sha256 differs); rescoring ${cell.key} by example id`);
    }
    await scoreResults(cell.results, loaded.byId, cell.task, suite.scorers);
    cell.summary = summarize(cell.results, loaded.byId, cell.task, suite.scorers);
    cell.scorers = suite.scorers.map((s) => s.name);
  }
  return run;
}
