# CLI

The package installs a `web-ai-evals` command (`pnpm wae` in this
repository). Without `--config`, commands use `evals.config.{ts,mts,js,mjs}`
in the current directory. `web-ai-evals --help` prints the usage below, and
`web-ai-evals --version` the version.

```
web-ai-evals init                                          # write a starter evals.config.ts
web-ai-evals run      [--config <file>] [--browsers a,b] [--backends a,b] [--suites a,b] [--limit N]
web-ai-evals doctor   [--config <file>]                   # environment + availability per backend
web-ai-evals report   <run.json...> [--out r.html]        # merge runs from several machines into one report
web-ai-evals diff     <before.json> [after.json] [--browsers chrome:chrome-canary] [--fail-on-flags]
web-ai-evals rescore  --config <file> <run.json>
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
                 [--resume results/<runId>.json [--retry | --rerun]]
```

Runs every suite × backend × browser in the config and writes
`results/<runId>.json` (after every cell, so a crash keeps what finished) plus
an HTML report next to it.

| Flag | What it does |
|---|---|
| `--config <file>` | The config file |
| `--browsers a,b` | Only these browser ids (`node` selects native Node backends) |
| `--backends a,b` | Only these backend ids |
| `--suites a,b` | Only these suite ids |
| `--limit N` | Only the first N examples of each suite |
| `--no-report` | Don't write the HTML report |
| `--resume <run.json>` | Add to an existing run: keep its cells (except those the browser died under) and run the ones it is missing into the same file: an interrupted run's rest, or browsers, backends and suites added to the config since |
| `--retry` | With `--resume`: also run the selected cells that failed (the model did not load, or no example ran) or no longer match the config again, replacing them in place |
| `--rerun` | With `--resume`: run all selected cells again, replacing them in place |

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

## doctor

```
web-ai-evals doctor [--config evals.config.ts] [--browsers a,b]
```

Launches each browser and prints its environment and each backend's
availability:

- the browser version, headful or headless, and the profile directory;
- the WebGPU adapter, the built-in AI globals that exist, and whether the
  page is cross-origin isolated;
- for Chrome and Edge with the Prompt API, the installed built-in model
  version and CPU-fallback warnings;
- every suite × backend as available (✔), downloadable (↓) or unavailable
  (✖), with the reason (no GPU, not enough disk, missing flag).

Native Node backends are checked too when the config has them.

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

## rescore

```
web-ai-evals rescore --config evals.config.ts <run.json> [--out run.json]
```

Re-applies the config's scorers to a stored run without a browser, and
writes the run (in place unless `--out` is given) and its HTML report.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | OK |
| 1 | An error, or the run produced no results at all |
| 2 | Flagged changes, with `--fail-on-flags` (`diff`) |
| 4 | A browser failed to launch, or to relaunch after a crash: the other browsers ran, and its cells are missing (`run`) |
