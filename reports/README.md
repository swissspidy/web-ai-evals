# Reports

Published at **https://swissspidy.github.io/web-ai-evals/**. The `Pages`
workflow deploys this directory (minus the build scripts and this README) on
every push to `main` that touches it or `docs/`.

## Docs pages

`docs/` holds the HTML version of the Markdown in [`../docs`](../docs), at
https://swissspidy.github.io/web-ai-evals/docs/. It is generated; edit the
Markdown, then rebuild and commit both:

```sh
node reports/build-docs.mjs
```

The script has no dependencies. It writes one page per `docs/*.md`, an index,
and `docs/style.css`, which reuses the `<style>` of `index.html` so the docs
look like the landing page. Links between docs pages become `.html` links,
links into `reports/` stay on the site, and links to other repository files
go to GitHub. The `Pages` workflow rebuilds the pages before deploying, and CI
fails when the committed pages don't match the Markdown. Add a page to the
nav order in `ORDER` at the top of the script; any other page is listed after
those.

## Reports

One report per machine. Each folder holds the run file and what is built from
it; the report grows as models and browsers are added or re-run (see
[Amending a run](../docs/cli.md#amending-a-run)).

| Report | Machine | Backends |
|---|---|---|
| [m4-pro](m4-pro/index.html) ([summary](m4-pro/summary.md), [MTP diff](m4-pro/mtp.html), [doctor](m4-pro/doctor.txt), [run file](m4-pro/run.json)) | Apple M4 Pro, 48 GB, Metal GPU, macOS 27.3, Chrome 160.0.8195.45, Edge Dev 161.0.4465.0, Node 26.13.1, 2026-12-20–21, full 900-example suites (3× repeats on built-in generative APIs, 95% CIs) | Gemini Nano and Gemma 4 (GPU, default and greedy), Gemma 4 + MTP, Edge's Aion-1.1-Instruct, Chrome and Edge Summarizer, Translator and Decisions APIs (`language-model` on `chrome-cpu` and Edge GPU), Gemma 4 E2B and Qwen3.5 2B on WebLLM, LFM3 1.7B, Qwen3.5 0.8B and Qwen3 0.6B on Transformers.js with native Node references, Gemini Helium cloud reference |
| [linux-cpu](linux-cpu/index.html) ([summary](linux-cpu/summary.md), [run file](linux-cpu/run.json)) | Archived 2026-11-30 snapshot: Linux VM, 4-core Xeon, 16 GB, **no GPU**, Chrome 158.0.8127.88 Stable, `force-cpu` preset (60-item summarization/triage; pre-fix inflated `tokens/s` removed, re-rendered with 95% CIs) | Gemini Nano, Summarizer and Translator APIs, Decisions API (`embedding-gemma-v1`, `language-model`) |

The first report (Chrome 154 and 156, 2026-09-29) is in the repository's
history:
[`reports/2026-09-29-cpu`](https://github.com/swissspidy/web-ai-evals/tree/2234bfb/reports/2026-09-29-cpu).

Build a report folder from its run file:

```sh
pnpm wae report reports/m4-pro/run.json --out reports/m4-pro/index.html --title "Built-in AI vs in-page models (Apple M4 Pro)"
pnpm wae report reports/m4-pro/run.json --markdown --out reports/m4-pro/summary.md
```

When you add a machine, also link its report from `index.html`.

## Updating a report

On a Mac, `scripts/run-mac-benchmarks.sh` runs the showcase into
`reports/<chip>/`. Run it again to amend that report: it adds missing cells,
runs failed ones and ones that no longer match `showcase.config.ts` again,
rebuilds the pages and commits them on a new branch. Pass `--browsers`,
`--backends` or `--suites` to limit what it touches, `--rerun` to measure
those again from scratch, and `--fresh` to start over.

Elsewhere, the same with the CLI:

```sh
pnpm wae run --config showcase.config.ts --resume reports/<machine>/run.json --retry --no-report
pnpm wae merge reports/<machine>/run.json results/<separate-run>.json   # fold in a run made separately
```
