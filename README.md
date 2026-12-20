# web-ai-evals

**Evals for the AI that ships inside the browser.**

Chrome and Edge ship language models behind web APIs: the Prompt API (Gemini
Nano, Gemma 4, Aion Instruct), Summarizer, Writer, Rewriter, Translator and the
Decisions API (`DecisionModel`). You
can't download those models and test them somewhere else. The browser is the
only place they run, and they change with every browser release.

web-ai-evals runs your dataset through them in real Chrome and Edge, scores
the answers, and tells you when a browser update changes them:

- **Quality of built-in AI.** Accuracy, ROUGE-L, chrF, JSON validity, LLM
  judge or your own scorer, on your data, per browser channel, with 95%
  confidence intervals and paired comparisons.
- **Drift.** Each run records the browser, model and component versions.
  `diff` and `nightly` flag when a new browser release changes the model or its
  scores. Runs check that each Chrome and Edge channel is the latest release,
  so the numbers are current.
- **Browser vs native.** Open-weight models (Transformers.js, WebLLM) can be
  scored anywhere. What only the browser shows is whether *the browser build*
  keeps that quality. Pair a browser backend with the same model run natively
  in Node, and the report shows the gap.
- **Compared with the cloud (optional).** Add Claude, Gemini or an
  OpenAI-compatible model to a config and it runs on the same suites, so the
  report shows how far the on-device models are from a cloud model and what
  the cloud costs.
- **Speed in context.** Time to first token, latency, tokens/s and cold
  starts are measured next to quality, so you can pick the model that is good
  enough *and* fast enough on the devices you care about.

```
suite (JSONL) × backends × browsers  ──►  results/<runId>.json  ──►  HTML report / diff
```

## Getting started

You need Node 24+ and Google Chrome. Gemini Nano needs a GPU with 4 GB+ of
VRAM, or 16 GB of RAM and 4 CPU cores, and 22 GB of free disk space ([Chrome's
requirements](https://developer.chrome.com/docs/ai/get-started#hardware)).

**1. Install and create a config**

```sh
npm install --save-dev web-ai-evals
npx web-ai-evals init
```

In a terminal, `init` asks which built-in APIs (Prompt, Summarizer,
Translator, Decisions), which open-weight model, which example suites and
Chrome channels to evaluate, and whether the machine has a GPU; `--yes` takes
the defaults. With the defaults it writes an `evals.config.ts` that runs
Gemini Nano and Chrome's Summarizer on two of the bundled example suites:

```ts
import { backend, defineConfig } from 'web-ai-evals';
import { sentiment, summarization } from 'web-ai-evals/suites';

export default defineConfig({
  name: 'my-evals',
  browsers: ['chrome'],
  backends: [backend.promptApi(), backend.summarizer()],
  suites: [
    { ...sentiment, limit: 20 },
    { ...summarization, limit: 6 },
  ],
});
```

**2. Check what this machine can run**

```sh
npx web-ai-evals doctor
```

`doctor` launches each browser and lists every backend as available,
downloadable or unavailable, with the reason (no GPU, not enough disk,
missing flag). It also says whether the browser is the latest release of
its channel. On a machine without a GPU, add `presets: ['force-cpu']` to the
browser to run Gemini Nano on the CPU.

**3. Run**

```sh
npx web-ai-evals run
```

The first run downloads Gemini Nano into a persistent profile under
`~/.cache/web-ai-evals/profiles/` (a few minutes); later runs reuse it. The
run writes `results/<runId>.json` and an HTML report next to it.

**4. Use your own data**

Put one example per line in a JSONL file, or inline them while you try
things out:

```ts
import { classification } from 'web-ai-evals/scorers';

suites: [
  {
    id: 'support-tickets',
    dataset: './data/tickets.jsonl', // {"id": "1", "input": "My card was charged twice", "expected": "billing"}
    task: { type: 'classify', labels: ['billing', 'bug', 'feature-request'] },
    scorers: [classification()],
  },
],
```

**5. Compare with an open-weight model, and check its browser build**

```sh
npm install --save-dev @huggingface/transformers
```

```ts
import { backend, defineConfig, withNativeReference } from 'web-ai-evals';

backends: [
  backend.promptApi(),
  // Qwen3 0.6B in the page on Wasm, plus the same weights run natively in Node.
  ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),
],
```

The report gets a **Browser vs reference** table: the score difference, the
share of identical answers, and examples that only fail in the browser.
[`examples/parity.config.ts`](examples/parity.config.ts) runs this without a
GPU or Chrome install.

**6. Track Chrome releases**

```ts
browsers: ['chrome', 'chrome-beta', 'chrome-canary'],
```

```sh
npx web-ai-evals run --require-latest           # skip and exit 3 if a channel is a major version behind
# exit 4: a browser failed to launch, so its cells are missing (the rest of the run is kept)
npx web-ai-evals diff results/old.json results/new.json --fail-on-flags
npx web-ai-evals diff results/run.json --browsers chrome:chrome-canary
```

`web-ai-evals nightly` does all three on a schedule; see
[docs/self-hosted-runner.md](docs/self-hosted-runner.md).

### Fresh numbers on a Mac

`scripts/run-mac-benchmarks.sh` runs the whole showcase (built-in models in
Chrome and Edge Dev, Gemma 4 and Qwen3 in the page) on an Apple silicon Mac:
it checks the browsers, walks you through the one Edge flag, runs `doctor`
and the suites, builds `reports/<chip>/` (amending it on later runs, or
starting over with `--fresh`) and commits it on a branch for you to push.
`--limit 20 --out reports/scratch` gives a quick pass first.

### From this repository

```sh
pnpm install && pnpm build
pnpm wae doctor --config showcase.config.ts
pnpm wae run --config evals.config.ts        # sentiment on Gemini Nano
pnpm wae run --config showcase.config.ts     # built-in AI vs WebLLM vs Transformers.js on all five suites
```

## How this compares

There are good browser AI *benchmarks*. They measure speed, and none of them
can call the built-in AI APIs:

| | Measures | Built-in AI APIs | Answer quality |
|---|---|---|---|
| **web-ai-evals** | Quality of answers on your data, drift across browser releases, browser vs native parity; speed alongside | ✅ | ✅ |
| [Web AI Compute Benchmark](https://github.com/GoogleChrome/webai-compute-benchmark) (Google Chrome) | Speedometer-style compute score for Transformers.js, LiteRT.js and Wasm workloads | — | — |
| [WebAI Bench](https://github.com/Sallamhamza/webai-bench) | Crowdsourced speed and "does it run" data for WebLLM, Transformers.js and wllama on visitors' devices | — | — (explicitly out of scope) |
| [Transformers.js Benchmarking](https://github.com/huggingface/transformers.js-benchmarking) (Hugging Face) | Speed of Transformers.js models in browsers, Node, Bun and Deno | — | — |

Use those for raw speed across many devices. Use web-ai-evals when you need
to know whether a built-in model is good enough for your feature, whether
the next Chrome changes that, and whether an in-page model's browser build
answers like the original.

## Status

Gemini Nano, Gemma 4 and the Summarizer, Translator and Decisions APIs are
verified end to end in Chrome 154 to 160, on a CPU-only Linux VM and on an
Apple M4 Pro, along with Edge's built-in model (`Aion-1.1-Instruct`, which
replaced Phi-4-mini) in Edge Dev 160, WebLLM, Transformers.js
(WebGPU, Wasm, and natively in Node and Bun) and the mock backend. The
Classifier polyfill and the cloud backends are not verified against the real
services yet. The [backend reference](docs/backends.md#status)
has the full table, with the browser and machine behind each result and the
known issues.

## Documentation

| Page | On GitHub | On the website |
|---|---|---|
| Configuration: config shape, browsers and presets, `backend.*` helpers, native references, generation options, suites, tasks, run options | [docs/configuration.md](docs/configuration.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/configuration.html) |
| Backends: every adapter, what it needs, which tasks it serves, verification status | [docs/backends.md](docs/backends.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/backends.html) |
| Scorers and metrics: every scorer, aggregate metrics, timings, summaries, parity | [docs/scorers.md](docs/scorers.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/scorers.html) |
| CLI: every command and flag, exit codes | [docs/cli.md](docs/cli.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/cli.html) |
| Automating built-in AI with Playwright: profiles, switches, model versions, known API issues | [docs/browser-automation.md](docs/browser-automation.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/browser-automation.html) |
| Self-hosted GPU runner for nightly drift checks | [docs/self-hosted-runner.md](docs/self-hosted-runner.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/self-hosted-runner.html) |
| Results log: every run, what it measured and found | [docs/results.md](docs/results.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/results.html) |
| Harbor integration assessment | [docs/harbor.md](docs/harbor.md) | [HTML](https://swissspidy.github.io/web-ai-evals/docs/harbor.html) |

The architecture and the run file schema are in
[ADR 0001](docs/adr/0001-architecture.md).

## Results

Each machine has **one report** that grows as models and browsers are added or
re-run, so everything in it compares on the same examples (on
**[GitHub Pages](https://swissspidy.github.io/web-ai-evals/)**, sources in
[`reports/`](reports); [docs/results.md](docs/results.md) logs every run):

- **[Apple M4 Pro](https://swissspidy.github.io/web-ai-evals/m4-pro/)**
  (Chrome 159–160, Edge Dev 160): Gemini Nano, Gemma 4 and Edge's
  `Aion-1.1-Instruct` (labeled `phi-4-mini` in that archived run), Multi-Token
  Prediction, the Summarizer, Translator and Decisions APIs, Gemma 4 E2B and
  Qwen3 in the page, with native references.
  - Gemini Nano leads on sentiment (0.933), translation (chrF 0.820) and
    triage (0.722); Gemma 4 decodes about twice as fast (~95 vs ~50 tokens/s)
    and extracts better (0.982 vs 0.970).
  - Edge's `Aion-1.1-Instruct` has the highest summarization ROUGE-L (0.376 on the 60
    short blurbs; ROUGE-L measures lexical overlap, not overall summary
    quality) and decodes faster than Gemini Nano and Gemma 4 without
    Multi-Token Prediction (~110 tokens/s; Gemma 4 with MTP reaches 128–180),
    but trails Gemini Nano on sentiment (0.850) and translation (0.730).
  - Multi-Token Prediction makes Gemma 4 1.7–1.9× faster on triage and
    extraction (1.4× on summaries, 1.1× on translation) at the same quality
    (scores within 0.007, Summarizer +0.022), though many answers are worded
    differently, e.g. 51 of 60 summaries
    ([diff](reports/m4-pro/mtp.md)).
  - The Decisions API: EmbeddingGemma answers in ~30 ms but scores well below
    the Prompt API (sentiment 0.763, triage 0.483); the `language-model`
    backend matches it on sentiment (0.897) and only runs on Chrome's CPU
    backend.
  - Qwen3 0.6B on Transformers.js Wasm gives the same answer as in Node on
    every example of every suite; on triage, Transformers.js WebGPU also
    matches Node on all 60 examples at 94.6 tokens/s (vs 7.9 on Wasm and 48.1
    in Node on CPU).
- **[CPU-only Linux VM](https://swissspidy.github.io/web-ai-evals/linux-cpu/)**
  (Chrome 158 Stable): Gemini Nano, the Summarizer and Translator APIs and the
  Decisions API without a GPU.

To fill in or redo part of a report, resume it: `wae run --resume
reports/<machine>/run.json --retry` runs what is missing, what failed and what
no longer matches the config, in place ([CLI](docs/cli.md#amending-a-run)).

## Integrations

- **Promptfoo:** `web-ai-evals/promptfoo` is a custom provider
  ([example and docs](examples/promptfoo)). Each promptfoo prompt goes through a backend in a real browser and
  comes back with `latencyMs`, token usage and `metadata.ttftMs` /
  `tokensPerSecond`.
- **Harbor:** assessed in [docs/harbor.md](docs/harbor.md). A browser
  *environment* is possible but a poor fit. The better route is a model bridge,
  which is documented as a follow-up.
- **Programmatic / Belay:** `BrowserSession` opens a browser, loads a backend
  and runs requests. [`examples/calibrate.ts`](examples/calibrate.ts) shows a
  calibration step: pick the best backend on this device from a small
  labeled set.

## CI

- `.github/workflows/ci.yml` runs on GitHub-hosted runners. It covers
  typecheck (the package, and the configs, suites, examples and tests at the
  root), publint, unit tests, and an end-to-end run with the mock backend in
  headless Chromium plus the Promptfoo provider.
- `.github/workflows/nightly.yml` runs on a **self-hosted GPU machine** (a Mac
  mini is ideal). It runs a small suite on Chrome Stable, Beta and Canary and
  fails when the built-in model or its quality changes. Setup is in
  [docs/self-hosted-runner.md](docs/self-hosted-runner.md).
- `.github/workflows/release.yml` keeps a "Version packages" pull request open
  while changesets are pending and stages the release on npm when it is
  merged. A maintainer then approves it on npmjs.com.

## Package

Everything ships as one npm package, [`web-ai-evals`](packages/web-ai-evals):

| Import | Contents |
|---|---|
| `web-ai-evals` | `defineConfig`, `backend.*`, `withNativeReference`, `runEvals`, `BrowserSession`, `computeParity`, types, JSONL datasets, prompt templates, stats |
| `web-ai-evals/scorers` | Scorers |
| `web-ai-evals/suites` | The example suites, with their data |
| `web-ai-evals/report` | HTML report, run diffs, Markdown summaries |
| `web-ai-evals/promptfoo` | Promptfoo provider |

The source is split the same way under
[`packages/web-ai-evals/src/`](packages/web-ai-evals/src), plus `runner/` (the
Node orchestrator and CLI) and `page-runtime/` (the in-page backend adapters,
bundled into `dist/www/`).

Releases use [Changesets](.changeset/README.md): run `pnpm changeset` in a pull
request that changes the package.

## Licenses

- Code: Apache-2.0.
- Datasets in `suites/`: written for this project, CC0-1.0.
- Models are downloaded from their publishers at run time and never
  redistributed. Their own terms apply:
  - Gemini Nano: Google's Generative AI Prohibited Use Policy and the Chrome
    terms
  - Aion Instruct (Edge built-in; formerly Phi-4-mini): Microsoft Edge terms
    (the open-weights Aion-1.0-Instruct-2.3B and Phi-4-mini releases are MIT)
  - Gemma 4: Apache-2.0
  - Earlier Gemma (1–3) and EmbeddingGemma: the Gemma Terms of Use
  - Qwen2.5, Qwen3 and Qwen3.5: Apache-2.0
  - LFM3 (Liquid AI): LFM Open License v1.0 (`lfm1.0`)
