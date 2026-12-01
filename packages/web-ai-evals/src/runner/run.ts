import {
  parseJsonl,
  resolveInput,
  SCHEMA_VERSION,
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
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveConfig, type EvalConfig, type ResolvedConfig, type SuiteConfig } from './config.js';
import { checkFreshness, describeFreshness } from './freshness.js';
import { hostInfo } from './host.js';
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
  resume?: { run: RunFile; file: string };
}

const BROWSER_GONE = /Target page, context or browser has been closed|Browser has been closed|browser has disconnected/i;

/** A cell from an interrupted run is reusable unless the browser died under it. */
function reusable(cell: CellResult): boolean {
  return !cell.results.some((r) => BROWSER_GONE.test(r.error ?? '')) && !BROWSER_GONE.test(cell.load.error ?? '');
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
  const done = new Set(run.cells.map((c) => c.key));
  if (options.resume) log(`resuming ${run.runId}: ${done.size} cells kept`);
  await mkdir(config.run.outDir, { recursive: true });
  const file = options.resume?.file ?? path.join(config.run.outDir, `${runId}.json`);
  const save = async () => {
    run.finishedAt = new Date().toISOString();
    await writeFile(file, JSON.stringify(run, null, 2));
  };

  const server = await startRuntimeServer(config.run.port);
  try {
    // One browser at a time, one backend at a time: no GPU contention between measurements.
    for (const browser of browsers) {
      const open = () => BrowserSession.open({ browser, profilesDir: config.run.profilesDir, serverUrl: server.url, log });
      log(`launching ${browser.id} (${browser.channel}${browser.headless ? ', headless' : ''})`);
      let session: BrowserSession;
      const record: RunBrowser = { id: browser.id, channel: browser.channel };
      run.browsers = [...(run.browsers ?? []).filter((b) => b.id !== browser.id), record];
      try {
        session = await open();
      } catch (err) {
        log(`could not launch ${browser.id}: ${(err as Error).message.split('\n')[0]}`);
        record.skipped = `failed to launch: ${(err as Error).message.split('\n')[0]}`;
        run.notes = [...(run.notes ?? []), `browser ${browser.id} failed to launch: ${(err as Error).message.split('\n')[0]}`];
        continue;
      }
      record.version = session.browser.version;
      if (config.run.checkLatest || config.run.requireLatest) {
        session.freshness = await checkFreshness(browser.channel, session.browser.version);
        record.freshness = session.freshness;
        if (session.freshness) {
          const line = describeFreshness(browser.id, session.browser.version, session.freshness);
          log(session.freshness.status === 'latest' ? line : `warning: ${line}; update it for current numbers`);
          if (config.run.requireLatest && session.freshness.status === 'behind-major') {
            record.skipped = `${line} (requireLatest)`;
            run.notes = [...(run.notes ?? []), `browser ${browser.id} skipped: ${record.skipped}`];
            await session.close();
            continue;
          }
        }
      }
      // A backend that failed to load (timeout or error) in this browser is not retried for
      // every suite: later cells reuse the failure instead of waiting out the load timeout again.
      const failedLoads = new Map<string, LoadReport>();
      // The cells this browser has to run (pairs its backends support), to tell whether a
      // failed relaunch left any out. Unsupported pairs produce no cell on purpose.
      const pairs = suites.flatMap((loaded) =>
        backendsFor(config, loaded.suite, filter)
          .filter((b) => !isNative(b) && (!b.browsers || b.browsers.includes(browser.id)))
          .map((spec) => ({ key: `${loaded.suite.id}/${spec.id}/${browser.id}`, kind: spec.kind, type: loaded.suite.task.type })),
      );
      const supported = await session.supports(pairs.map((p) => [p.kind, p.type])).catch(() => pairs.map(() => true));
      const todo = pairs.filter((_, i) => supported[i]).map((p) => p.key);
      try {
        browserCells: for (const loaded of suites) {
          for (const spec of backendsFor(config, loaded.suite, filter).filter((b) => !isNative(b) && (!b.browsers || b.browsers.includes(browser.id)))) {
            if (done.has(`${loaded.suite.id}/${spec.id}/${browser.id}`)) continue;
            let cell: CellResult | undefined;
            for (let attempt = 1; ; attempt++) {
              try {
                cell = await runCell(session, config, loaded, spec, log, failedLoads.get(spec.id));
                if (cell && (cell.load.status === 'timeout' || cell.load.status === 'error') && !failedLoads.has(spec.id)) {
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
                if (cell && reusable(cell)) run.cells.push(cell);
                // If cells are now missing, report it like a failed launch (the CLI exits 4).
                const have = new Set(run.cells.map((c) => c.key));
                if (todo.some((k) => !have.has(k))) record.skipped = `failed to launch after a crash: ${msg}`;
                await save();
                break browserCells;
              }
            }
            if (!cell) continue;
            run.cells.push(cell);
            await save();
            options.onCell?.(cell, run);
          }
        }
      } finally {
        await session.close();
      }
    }
    for (const runtime of nativeRuntimes) {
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
            run.cells.push(cell);
            await save();
            options.onCell?.(cell, run);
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
  const task = suite.task;
  const key = `${suite.id}/${spec.id}/${session.id}`;
  // A task API that cannot do this task at all (e.g. Translator on summarization) is not a result.
  const pre = await session.availability(spec, task);
  if (pre.availability === 'unavailable' && pre.reason?.includes('does not support task')) {
    log(`- ${key}: skipped (${pre.reason})`);
    return undefined;
  }
  log(`▶ ${key}: ${examples.length} examples`);
  const opts = config.run;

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
    for (let repeat = 1; repeat <= opts.repeats; repeat++) {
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
  log(
    `✔ ${key}: ${summary.ok}/${summary.total} ok` +
      (summary.scores[primary] !== undefined ? `, ${primary}=${summary.scores[primary].toFixed(3)}` : '') +
      (summary.ttftMs ? `, ttft p50=${summary.ttftMs.p50.toFixed(0)} ms` : '') +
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
