#!/usr/bin/env node
import type { RunFile } from '../core/index.js';
import { diffRuns, renderDiff, renderDiffMarkdown, renderMarkdown, renderReport } from '../report/index.js';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { DEFAULT_PORT, findConfig, loadConfig } from './config.js';
import { builtInDiagnostics } from './diagnostics.js';
import { checkFreshness, compareVersions } from './freshness.js';
import { builtInCpuFallbackWarning, builtInModelVersions } from './host.js';
import { initProject, promptInitChoices, type InitChoices } from './init.js';
import { isNative, NATIVE_RUNTIMES, NativeSession, runtimeExecutable } from './native.js';
import { mergeRuns } from './merge.js';
import { runNightly } from './nightly.js';
import { loadRunExamples, rescoreRun, runEvals } from './run.js';
import { startRuntimeServer } from './server.js';
import { BrowserSession } from './session.js';
import { TOOL } from './version.js';

const HELP = `web-ai-evals — run and compare LLM evals inside real browsers

Usage:
  web-ai-evals init [--out evals.config.ts] [--yes]   (.mts in CommonJS packages)
  web-ai-evals run [--config evals.config.ts] [--browsers a,b] [--backends a,b] [--suites a,b] [--limit N] [--no-report]
                    [--resume results/<runId>.json [--retry | --rerun]] [--require-latest]
  web-ai-evals merge <run.json> <more.json...> [--out merged.json]
  web-ai-evals doctor [--config evals.config.ts] [--browsers a,b]
  web-ai-evals report <run.json...> [--out report.html] [--title T] [--markdown]
  web-ai-evals diff <before.json> [after.json] [--browsers before:after] [--out diff.html]
                    [--score-threshold 0.05] [--latency-ratio 1.5] [--markdown] [--fail-on-flags]
  web-ai-evals rescore --config evals.config.ts <run.json> [--out run.json]
  web-ai-evals nightly --config nightly.config.ts [--history dir] [--score-threshold 0.05] [--latency-ratio 1.5]
                    [--fail-on-flags] [--require-latest]
  web-ai-evals serve [--port ${DEFAULT_PORT}]
  web-ai-evals --version

init     Writes a starter evals.config.ts into the current directory. In a terminal it asks
         which APIs, models, suites and channels to evaluate; --yes takes the defaults.
run      Runs every suite × backend × browser in the config and writes results/<runId>.json
         plus an HTML report next to it. --resume adds the cells a run is missing (new
         browsers, backends or suites, or ones an interrupted run never reached) to that
         run file. With it, --retry also runs the selected cells that failed again (the
         model did not load, or no example ran) and --rerun runs all selected cells again;
         the new results replace the old ones in place.
merge    Folds later run files into the first (same cells are replaced, new ones added) and
         writes it back, or to --out. For runs made on the same machine.
doctor   Launches each browser and prints its environment and each backend's availability.
diff     Compares two runs (or two browsers inside one run) and flags model version
         changes, score changes and latency changes. --fail-on-flags exits 2.
nightly  Runs the config, diffs it against the previous run with the same name in the
         history directory (drift) and across browser channels. --fail-on-flags exits 2
         when drift is flagged.
rescore  Re-applies the config's scorers to a stored run without a browser.

--require-latest skips any Chrome or Edge channel that is a major version behind
its latest release and exits 3, so stale numbers are never published.

Exit codes: 0 ok · 1 error or no results · 2 flagged changes (--fail-on-flags)
· 3 a channel too far behind (--require-latest) · 4 a browser failed to launch or
relaunch, so its cells are missing (the run has other cells: other browsers,
native backends or resumed ones). When several apply, the first of 3, 1, 2, 4 wins.

Without --config, commands use evals.config.{ts,mts,js,mjs} in the current directory.
`;

/** Quote a path for POSIX shells: single quotes, so nothing in it is expanded. */
const shellQuote = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);
/** A browser was skipped because it was a major version behind (--require-latest). */
const staleSkipped = (run: RunFile) => (run.browsers ?? []).some((b) => b.skipped?.includes('requireLatest'));
/** Browsers that failed to launch: their cells are missing from the run, so say so and exit 4. */
const launchFailures = (run: RunFile) => (run.browsers ?? []).filter((b) => b.skipped?.startsWith('failed to launch'));
function reportLaunchFailures(run: RunFile): boolean {
  const failed = launchFailures(run);
  for (const b of failed) console.error(`warning: ${b.id} ${b.skipped}; its cells are missing from this run`);
  return failed.length > 0;
}
const list = (v: unknown) => (typeof v === 'string' && v ? v.split(',').map((s) => s.trim()).filter(Boolean) : undefined);
const readRun = async (f: string) => JSON.parse(await readFile(f, 'utf8')) as RunFile;
/** `run.json` → `run.html`. A file without the .json extension gets the new one appended, never replaced. */
const sibling = (file: string, ext: string) => (file.endsWith('.json') ? file.slice(0, -'.json'.length) : file) + ext;
/** A numeric option; anything that isn't a number is an error instead of a silent NaN. */
const numeric = (name: string, v: string | undefined, min = -Infinity): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (v.trim() === '' || !Number.isFinite(n) || n < min) throw new Error(`--${name} needs a number${min > -Infinity ? ` of at least ${min}` : ''}, got "${v}"`);
  return n;
};

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${TOOL.version}\n`);
    return 0;
  }
  if (command === '--help' || command === '-h') {
    process.stdout.write(HELP);
    return 0;
  }
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      config: { type: 'string', short: 'c' },
      browsers: { type: 'string' },
      backends: { type: 'string' },
      suites: { type: 'string' },
      limit: { type: 'string' },
      out: { type: 'string', short: 'o' },
      title: { type: 'string' },
      markdown: { type: 'boolean' },
      'no-report': { type: 'boolean' },
      'fail-on-flags': { type: 'boolean' },
      'score-threshold': { type: 'string' },
      'latency-ratio': { type: 'string' },
      port: { type: 'string' },
      history: { type: 'string' },
      resume: { type: 'string' },
      retry: { type: 'boolean' },
      rerun: { type: 'boolean' },
      'require-latest': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      yes: { type: 'boolean', short: 'y' },
    },
  });
  if (!command || values.help || command === 'help') {
    process.stdout.write(HELP);
    return 0;
  }

  switch (command) {
    case 'init': {
      // In a terminal, ask what to evaluate; --yes (or no terminal) writes the default starter.
      let choices: InitChoices | undefined;
      if (!values.yes && process.stdin.isTTY && process.stdout.isTTY) {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          choices = await promptInitChoices({ ask: (q) => rl.question(`\n${q}`) });
        } finally {
          rl.close();
        }
      }
      const file = await initProject(process.cwd(), values.out, choices);
      // Omit --config only when discovery would pick this very file (not an older evals.config.* next to it).
      const flag = findConfig() === file ? '' : ` --config ${shellQuote(path.relative(process.cwd(), file))}`;
      console.error(`wrote ${file}\n\nnext:\n  npx web-ai-evals doctor${flag}   # what can this machine run?\n  npx web-ai-evals run${flag}      # run the evals`);
      return 0;
    }

    case 'run': {
      const config = await loadConfig(values.config);
      if (values['require-latest']) config.run.requireLatest = true;
      if ((values.retry || values.rerun) && !values.resume) throw new Error('--retry and --rerun need --resume <run.json>');
      if (values.retry && values.rerun) throw new Error('use --retry or --rerun, not both');
      const retry = values.rerun ? ('all' as const) : values.retry ? ('failed' as const) : undefined;
      const resume = values.resume ? { run: await readRun(values.resume), file: values.resume, retry } : undefined;
      const { run, file } = await runEvals(config, {
        resume,
        filter: { browsers: list(values.browsers), backends: list(values.backends), suites: list(values.suites), limit: numeric('limit', values.limit, 0) },
      });
      console.error(`results: ${file}`);
      if (!values['no-report']) {
        const html = sibling(file, '.html');
        await writeFile(html, renderReport([run], { examples: await loadRunExamples([run]) }));
        console.error(`report:  ${html}`);
      }
      if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, renderMarkdown([run]), { flag: 'a' });
      if (staleSkipped(run)) return 3;
      if (!run.cells.length) return 1;
      return reportLaunchFailures(run) ? 4 : 0;
    }

    case 'merge': {
      if (positionals.length < 2) throw new Error('merge needs at least two run files');
      const merged = mergeRuns(await Promise.all(positionals.map(readRun)), { warn: (m) => console.error(`warning: ${m}`) });
      const out = values.out ?? positionals[0];
      await writeFile(out, JSON.stringify(merged, null, 2));
      console.error(`merged ${positionals.length} runs (${merged.cells.length} cells) into ${out}`);
      return 0;
    }

    case 'doctor': {
      const config = await loadConfig(values.config);
      const server = await startRuntimeServer(config.run.port);
      try {
        const only = list(values.browsers);
        for (const browser of config.browsers.filter((b) => !only || only.includes(b.id))) {
          let session: BrowserSession;
          try {
            session = await BrowserSession.open({ browser, profilesDir: config.run.profilesDir, serverUrl: server.url });
          } catch (err) {
            console.log(`✖ ${browser.id}: ${(err as Error).message.split('\n')[0]}`);
            continue;
          }
          try {
            const env = await session.pageEnvironment();
            console.log(`\n${browser.id} — ${session.browser.version} (${browser.headless ? 'headless' : 'headful'})`);
            console.log(`  profile:  ${session.browser.profileDir}`);
            console.log(`  WebGPU:   ${env.gpu ? [env.gpu.vendor, env.gpu.architecture, env.gpu.description].filter(Boolean).join(' / ') + (env.gpu.isFallbackAdapter ? ' (fallback)' : '') : 'no adapter'}`);
            console.log(`  built-in: ${Object.entries(env.builtInApis).map(([k, v]) => `${k}${v ? '' : ' ✖'}`).join(', ')}`);
            console.log(`  isolated: ${env.crossOriginIsolated}`);
            const fresh = await checkFreshness(browser.channel, session.browser.version);
            if (fresh) {
              const newerRollout = fresh.rollingOut && compareVersions(fresh.rollingOut, session.browser.version) > 0;
              console.log(
                `  latest:   ${fresh.status === 'latest' ? '✔ up to date' : `✖ ${fresh.latest} is out (${fresh.status === 'behind-major' ? 'major' : 'patch'} update)`}` +
                  (newerRollout ? `, ${fresh.rollingOut} rolling out` : ''),
              );
            }
            if (browser.channel !== 'chromium' && env.builtInApis.LanguageModel) {
              const preferGemma4 = session.browser.flags.some((f) => f.includes('AIApiFoundationalModel:model_version/v4'));
              const diag = await builtInDiagnostics(session.browser.context);
              const mv = await builtInModelVersions(session.browser.profileDir, { preferGemma4 });
              if (mv?.baseModel) {
                const ver = mv.baseModelVersion && mv.onDeviceModel && mv.baseModelVersion !== mv.onDeviceModel
                  ? `${mv.baseModelVersion} (component ${mv.onDeviceModel})`
                  : (mv.baseModelVersion ?? mv.onDeviceModel ?? '');
                console.log(
                  `  model:    ${mv.baseModel}${ver ? ` ${ver}` : ''}` +
                    (mv.activeAsset ? ` [${mv.activeAsset}]` : '') +
                    (mv.llmRuntime ? ` (runtime ${mv.llmRuntime})` : ''),
                );
              }
              const cpuWarn = builtInCpuFallbackWarning(mv, {
                webgpu: env.webgpu,
                isFallbackAdapter: env.gpu?.isFallbackAdapter,
                flags: session.browser.flags,
              });
              if (cpuWarn) console.log(`  ! warning: ${cpuWarn}`);
              if (diag) {
                console.log(
                  `  on-device model: performance class ${diag.performanceClass ?? '?'}` +
                    (diag.crashCount ? `, crash count ${diag.crashCount.current}/${diag.crashCount.max}` : ''),
                );
                for (const b of diag.blockers) console.log(`    ✖ ${b}`);
                for (const a of diag.assets) console.log(`    · ${a}`);
              }
            }
            for (const suite of config.suites) {
              for (const spec of config.backends.filter((b) => !isNative(b) && (!suite.backends || suite.backends.includes(b.id)) && (!b.browsers || b.browsers.includes(browser.id)))) {
                const a = await session.availability(spec, suite.task);
                console.log(`  ${a.availability === 'unavailable' ? '✖' : a.availability === 'available' ? '✔' : '↓'} ${suite.id}/${spec.id}: ${a.availability}${a.reason ? ` — ${a.reason}` : ''}`);
              }
            }
          } finally {
            await session.close();
          }
        }
        for (const runtime of NATIVE_RUNTIMES.filter((rt) => config.backends.some((b) => b.runtime === rt) && (!only || only.includes(rt)))) {
          const native = new NativeSession(undefined, runtime);
          const exe = runtimeExecutable(runtime);
          console.log(
            runtime === 'cloud'
              ? `\ncloud — cloud APIs, called from Node.js (${exe})`
              : `\n${runtime} — ${exe ? `${runtime === 'bun' ? 'Bun' : 'Node.js'} (${exe})` : 'not installed'} (native reference backends)`,
          );
          for (const suite of config.suites) {
            for (const spec of config.backends.filter((b) => b.runtime === runtime && (!suite.backends || suite.backends.includes(b.id)))) {
              const a = await native.availability(spec, suite.task);
              console.log(`  ${a.availability === 'unavailable' ? '✖' : a.availability === 'available' ? '✔' : '↓'} ${suite.id}/${spec.id}: ${a.availability}${a.reason ? ` — ${a.reason}` : ''}`);
            }
          }
        }
      } finally {
        await server.close();
      }
      return 0;
    }

    case 'report': {
      if (!positionals.length) throw new Error('report needs at least one run file');
      const runs = await Promise.all(positionals.map(readRun));
      const out = values.out ?? sibling(positionals[0], values.markdown ? '.md' : '.html');
      await writeFile(out, values.markdown ? renderMarkdown(runs) : renderReport(runs, { title: values.title, examples: await loadRunExamples(runs) }));
      console.error(`report: ${out}`);
      return 0;
    }

    case 'diff': {
      if (!positionals.length) throw new Error('diff needs one or two run files');
      const before = await readRun(positionals[0]);
      const after = positionals[1] ? await readRun(positionals[1]) : before;
      const pair = values.browsers?.split(':');
      if (!positionals[1] && pair?.length !== 2) throw new Error('with a single run, pass --browsers before:after');
      const diff = diffRuns(before, after, {
        browsers: pair?.length === 2 ? { before: pair[0], after: pair[1] } : undefined,
        scoreThreshold: numeric('score-threshold', values['score-threshold'], 0),
        latencyRatio: numeric('latency-ratio', values['latency-ratio'], 1),
      });
      process.stdout.write(renderDiffMarkdown(diff) + '\n');
      if (values.out) {
        await writeFile(values.out, values.markdown ? renderDiffMarkdown(diff) : renderDiff(diff, { title: values.title }));
        console.error(`diff: ${values.out}`);
      }
      if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, renderDiffMarkdown(diff), { flag: 'a' });
      return values['fail-on-flags'] && diff.flags.length ? 2 : 0;
    }

    case 'rescore': {
      const config = await loadConfig(values.config);
      const file = positionals[0];
      if (!file) throw new Error('rescore needs a run file');
      const run = await rescoreRun(await readRun(file), config);
      const out = values.out ?? file;
      await writeFile(out, JSON.stringify(run, null, 2));
      await writeFile(sibling(out, '.html'), renderReport([run], { examples: await loadRunExamples([run]) }));
      console.error(`rescored: ${out}`);
      return 0;
    }

    case 'nightly': {
      const config = await loadConfig(values.config ?? 'nightly.config.ts');
      if (values['require-latest']) config.run.requireLatest = true;
      const res = await runNightly(config, {
        historyDir: values.history,
        diff: {
          scoreThreshold: numeric('score-threshold', values['score-threshold'], 0),
          latencyRatio: numeric('latency-ratio', values['latency-ratio'], 1),
        },
      });
      process.stdout.write(res.markdown + '\n');
      if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, res.markdown, { flag: 'a' });
      console.error(`results: ${res.file}${res.previous ? `\ncompared with: ${res.previous}` : ''}`);
      if (process.env.GITHUB_OUTPUT) await writeFile(process.env.GITHUB_OUTPUT, `run-file=${res.file}\n`, { flag: 'a' });
      if (staleSkipped(res.run)) return 3;
      if (!res.run.cells.length) return 1;
      if (values['fail-on-flags'] && res.drift?.flags.length) return 2;
      return reportLaunchFailures(res.run) ? 4 : 0;
    }

    case 'serve': {
      const server = await startRuntimeServer(numeric('port', values.port, 0) ?? DEFAULT_PORT);
      console.error(`page runtime at ${server.url} (Ctrl+C to stop)`);
      await new Promise(() => {});
      return 0;
    }

    default:
      process.stderr.write(`unknown command "${command}"\n\n${HELP}`);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(`error: ${(err as Error).message}`);
    if (process.env.DEBUG) console.error(err);
    process.exit(1);
  },
);
