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
Chrome and Edge Dev, Gemma 4, Qwen3.5, LFM3 and Qwen3 in the page, plus
optional cloud baselines with `WAE_CLOUD=1` or `WAE_CLOUD=gemini`) on an Apple
silicon Mac:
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
Apple M4 Pro, along with Edge Dev 161's built-in model (`Aion-1.1-Instruct`
`2026.12.19.1`, which replaced Phi-4-mini), Summarizer, Translator
(`EdgeTranslateKit`) and Decisions API (`language-model` on the GPU), WebLLM,
Transformers.js (WebGPU, Wasm, and natively in Node and Bun), the Gemini cloud
backend (`gemini-helium`) and the mock backend. The Classifier polyfill and
the Claude and OpenAI-compatible cloud backends are not verified against the
real services yet. The [backend reference](docs/backends.md#status)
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
  (2026-12-20–21, Chrome 160.0.8195.45, Edge Dev 161.0.4465.0, Node 26.13.1):
  900 examples across the five suites (sentiment 300, summarization 100,
  extraction 150, translation 200, triage 150), with 3× repeats (fresh session
  per repeat on non-greedy built-in generative backends), 95% confidence
  intervals and paired bootstrap comparisons, plus Gemini Helium as an
  optional cloud reference ([summary](reports/m4-pro/summary.md)).
  - **Sentiment:** Gemini Nano leads all local backends at 0.937 (95% CI
    0.909–0.963; greedy 0.933), ahead of built-in Gemma 4 (0.881, paired
    Δ +0.056), Gemma 4 E2B on WebLLM (0.873) and Edge's `Aion-1.1-Instruct`
    (0.843).
  - **Extraction and triage are tight ties at the top:** on extraction, Gemma 4
    E2B on WebLLM (0.987), built-in Gemma 4 (greedy 0.985, MTP 0.982, default
    0.979) and Qwen3.5 2B on WebLLM (0.983) are statistically tied; Gemini Nano
    is close behind (0.971, greedy 0.973) and Edge trails (0.957). On triage,
    Gemma 4 E2B on WebLLM (0.758), built-in Gemma 4 (0.735, greedy 0.731, MTP
    0.729) and Gemini Nano (0.732, greedy 0.729) all tie within 95% paired CIs,
    ahead of Qwen3.5 2B (0.642) and Edge (0.567). Built-in Gemma 4 matches
    Gemma 4 E2B on WebLLM on all five suites while decoding 2.6–3.6× faster
    (96.5–99.1 vs 27.6–38.3 tokens/s, and ~2× Gemini Nano's 44.2–48.9).
  - **Summarization and translation:** every Summarizer API beats its own
    browser's Prompt API on ROUGE-L (lexical overlap on 100 short texts, not
    overall quality). Edge's Summarizer (0.383, 0.363–0.404, 110.1 tokens/s)
    ties LFM3 1.7B on Transformers.js WebGPU (0.377) and beats Chrome's
    Summarizer on Nano (0.357), Edge's Prompt API (0.356, 100.5–112.9
    tokens/s across suites) and Gemma 4's Summarizer (0.347, 0.354 with MTP).
    On translation, Edge's Translator (`EdgeTranslateKit`, chrF 0.830, 11 ms
    median) ties Gemini Nano (0.822, 429 ms; greedy 0.823), Gemma 4 E2B on
    WebLLM (0.813) and Gemma 4 + MTP (0.812), and edges out Chrome's Translator
    (0.812, 3 ms; paired Δ +0.018, 0.002–0.033); Edge's Prompt API trails at
    0.727.
  - **Multi-Token Prediction** speeds up Gemma 4 decoding by 1.97× on
    extraction (96.0 → 189.4 tokens/s), 1.67× on triage (95.6 → 160.1), 1.42×
    on greedy summaries (95.6 → 136.2), 1.33× on the Summarizer (96.2 → 127.6)
    and 1.21× on translation (95.6 → 115.9). Every paired score CI crosses
    zero, though wording shifts (85/100 greedy summaries, 49/200 translations,
    0/300 sentiment; the Summarizer also becomes 100% deterministic with MTP,
    vs 0% identical across fresh sessions without it)
    ([diff](reports/m4-pro/mtp.md)).
  - **Decisions API:** EmbeddingGemma answers in 29 ms but trails on accuracy
    (sentiment 0.763, triage 0.456). The `language-model` backend on Chrome's
    CPU backend scores 0.897 (743 ms; behind Nano's GPU Prompt API, tied with
    Gemma 4) and 0.629 (1.97 s); on Edge Dev 161 it runs on the GPU (67 ms /
    256 ms) at 0.687 and 0.520. All three are overconfident (triage ECE
    0.233–0.285).
  - **Browser vs native:** Qwen3 0.6B (`q4`) is 100% identical across Wasm
    (7.2–8.6 tokens/s), WebGPU (98.7–118.8, 12–14× Wasm) and Node (48.3–57.0)
    on all five suites. Qwen3.5 0.8B (`q4`) is 100% identical between WebGPU
    (90.9–111.8 tokens/s) and Node, but fails to load on Wasm (missing
    `GatherBlockQuantized(1)` kernel). LFM3 1.7B (`q4f16`, external
    `.onnx_data`) loads in ~1 s and decodes at 114.8–124.6 tokens/s on WebGPU,
    with small `q4f16` divergence from Node (sentiment 0.663 vs 0.700,
    Δ −0.037, 91.7% identical; 33.0% identical on summaries).
  - **Cloud reference (`gemini-helium`, `effort: 'low'`):** beats the best
    local backend on all five suites — sentiment 1.000 (+0.063), summarization
    0.427 (+0.044), extraction 0.998 (+0.012), translation 0.894 (+0.063),
    triage 0.842 (+0.084) — at 1.97–2.34 s median latency and $1.00 total
    ($0.9999) for all 900 examples.
- **[CPU-only Linux VM](https://swissspidy.github.io/web-ai-evals/linux-cpu/)**
  (archived 2026-11-30 snapshot, Chrome 158.0.8127.88 Stable, pre-expansion
  60-item summarization and triage): Gemini Nano, the Summarizer and Translator
  APIs and the Decisions API without a GPU, re-rendered with 95% CIs and
  pre-fix `tokens/s` removed from five affected cells.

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
