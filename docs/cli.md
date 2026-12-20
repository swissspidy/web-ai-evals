# CLI

The package installs a `web-ai-evals` command (`pnpm wae` in this
repository). Without `--config`, commands use `evals.config.{ts,mts,js,mjs}`
in the current directory. `web-ai-evals --help` prints the usage below, and
`web-ai-evals --version` the version.

```
web-ai-evals init                                          # write a starter evals.config.ts
web-ai-evals run      [--config <file>] [--browsers a,b] [--backends a,b] [--suites a,b] [--limit N] [--require-latest]
web-ai-evals doctor   [--config <file>]                   # environment + availability per backend + latest-release check
web-ai-evals report   <run.json...> [--out r.html]        # merge runs from several machines into one report
web-ai-evals diff     <before.json> [after.json] [--browsers chrome:chrome-canary] [--fail-on-flags]
web-ai-evals nightly  --config nightly.config.ts --history <dir> [--fail-on-flags] [--require-latest]
web-ai-evals rescore  --config <file> <run.json>
web-ai-evals serve                                         # serve the page runtime for manual debugging
```

Lists (`--browsers`, `--backends`, `--suites`) are comma-separated ids.
`--config` has the short form `-c`, `--out` has `-o`.

## init

```
web-ai-evals init [--out evals.config.ts]
```

Writes a starter `evals.config.ts` into the current directory: Gemini Nano
and Chrome's Summarizer on two of the bundled suites. In a CommonJS package
it writes `evals.config.mts` instead, so Node loads it as an ES module. It
prints the `doctor` and `run` commands to try next.

## run

```
web-ai-evals run [--config evals.config.ts] [--browsers a,b] [--backends a,b] [--suites a,b] [--limit N] [--no-report]
                 [--resume results/<runId>.json [--retry | --rerun]] [--require-latest]
```

Runs every suite × backend × browser in the config and writes
`results/<runId>.json` (after every cell, so a crash keeps what finished) plus
an HTML report next to it.

| Flag | What it does |
|---|---|
| `--config <file>` | The config file |
| `--browsers a,b` | Only these browser ids (`node` and `bun` select the native runtimes) |
| `--backends a,b` | Only these backend ids |
| `--suites a,b` | Only these suite ids |
| `--limit N` | Only the first N examples of each suite |
| `--no-report` | Don't write the HTML report |
| `--resume <run.json>` | Add to an existing run: keep its cells (except those the browser died under) and run the ones it is missing into the same file: an interrupted run's rest, or browsers, backends and suites added to the config since |
| `--retry` | With `--resume`: also run the selected cells that failed (the model did not load, or no example ran) or no longer match the config again, replacing them in place |
| `--rerun` | With `--resume`: run all selected cells again, replacing them in place |
| `--require-latest` | Skip any Chrome or Edge channel that is a major version behind its latest release and exit 3, so stale numbers are never published (same as `run.requireLatest`) |

In GitHub Actions, a Markdown summary is appended to the job summary.

### Amending a run

A run file can be the one place where every model on a machine is compared,
grown over several sessions instead of redone:

```sh
# Edge's model failed to load: fix that, then run just its cells again.
web-ai-evals run --resume reports/m4-pro/run.json --retry --browsers edge
# A backend was added to the config: only its cells run.
web-ai-evals run --resume reports/m4-pro/run.json --backends my-new-backend
# Measure a backend again from scratch.
web-ai-evals run --resume reports/m4-pro/run.json --rerun --backends gemini-nano
```

A cell no longer matches the config when its dataset changed, it ran a
different number of examples (`--limit`), its resolved prompt or task settings
changed (including updates to the built-in default prompts, labels or
questions), its repeat count changed, or its backend's settings (model, device, dtype, options,
generation) differ. A plain `--resume` keeps such
cells and lists them; `--retry` runs them again. A browser with nothing left
to run is not launched. If a browser was updated since the cells it kept were
measured, the run notes it, and each cell's environment records its version.

## merge

```
web-ai-evals merge <run.json> <more.json...> [--out merged.json]
```

Folds the later run files into the first and writes it back (or to `--out`):
a cell with the same key (suite/backend/browser) is replaced in place, new
cells are added, browsers are merged by id and notes are kept once. The result
keeps the first run's id and machine; merging a run from a different machine
prints a warning, as its numbers aren't comparable. Use it to combine runs
made separately on the same machine into one report.

## doctor

```
web-ai-evals doctor [--config evals.config.ts] [--browsers a,b]
```

Launches each browser and prints its environment and each backend's
availability:

- the browser version, headful or headless, and the profile directory;
- the WebGPU adapter, the built-in AI globals that exist, and whether the
  page is cross-origin isolated;
- whether the browser is the latest release of its channel (and what is
  rolling out);
- for Chrome with the Prompt API, the on-device model's performance class,
  crash count, install blockers (for example not enough disk) and assets;
- every suite × backend as available (✔), downloadable (↓) or unavailable
  (✖), with the reason (no GPU, not enough disk, missing flag).

Native runtimes (`node`, `bun`) are checked too when the config has native
backends.

## report

```
web-ai-evals report <run.json...> [--out report.html] [--title T] [--markdown]
```

Merges one or more run files, for example from several machines, into one
standalone HTML report. With more than one run file, every row is labelled
with its machine. `--markdown` writes a Markdown summary instead. The
output defaults to the first run file with `.html` (or `.md`).

## diff

```
web-ai-evals diff <before.json> [after.json] [--browsers before:after] [--out diff.html]
                  [--score-threshold 0.05] [--latency-ratio 1.5] [--markdown] [--fail-on-flags]
```

`diff` flags changes to the built-in model version, scores that move by at
least 0.05, and latency or throughput that changes by ×1.5 or more. It works
between two runs (drift) or between two browsers in one run
(Stable vs Canary):

```sh
web-ai-evals diff results/old.json results/new.json --fail-on-flags
web-ai-evals diff results/run.json --browsers chrome:chrome-canary
```

| Flag | What it does |
|---|---|
| `--browsers before:after` | Compare these two browser ids; required with a single run file |
| `--score-threshold N` | Smallest score change that is flagged (default 0.05) |
| `--latency-ratio N` | Smallest factor of change in TTFT, latency or throughput that is flagged (default 1.5) |
| `--out <file>` | Also write the diff as HTML (or Markdown with `--markdown`) |
| `--title T` | Title of the HTML diff |
| `--fail-on-flags` | Exit 2 when anything is flagged |

The Markdown diff is always printed to stdout (and appended to the GitHub
Actions job summary).

## nightly

```
web-ai-evals nightly --config nightly.config.ts [--history dir] [--score-threshold 0.05] [--latency-ratio 1.5]
                     [--fail-on-flags] [--require-latest]
```

Runs the config, diffs it against the previous run with the same name in the
history directory (drift) and across browser channels. It writes
`<runId>.json`, `.html`, `.diff.html` and `.md` into the history directory
(default: the config's `run.outDir`) and prints the Markdown summary.
`--config` defaults to `nightly.config.ts`. `--fail-on-flags` exits 2 when
drift is flagged; `--require-latest` works as for `run`. In GitHub Actions it
also writes `run-file=<path>` to the step outputs. Running it on a schedule
is described in [Self-hosted GPU runner](self-hosted-runner.md).

## rescore

```
web-ai-evals rescore --config evals.config.ts <run.json> [--out run.json]
```

Re-applies the config's scorers to a stored run without a browser, and
writes the run (in place unless `--out` is given) and its HTML report. Use it
to add a scorer, or an LLM judge, to a run you already have.

## serve

```
web-ai-evals serve [--port 47831]
```

Serves the page runtime for manual debugging (Ctrl+C to stop).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | OK |
| 1 | An error, or the run produced no results at all |
| 2 | Flagged changes, with `--fail-on-flags` (`diff`, `nightly`) |
| 3 | A Chrome or Edge channel is a major version behind its latest release, with `--require-latest` (`run`, `nightly`); that browser was skipped |
| 4 | A browser failed to launch, or to relaunch after a crash: the other browsers ran, and its cells are missing (`run`, `nightly`) |

When several apply, the first wins: 3, 1, 2, then 4. A browser that didn't
launch also shows up in a diff as missing cells, so with `--fail-on-flags`
it can exit 2.
