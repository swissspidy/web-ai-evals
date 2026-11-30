# web-ai-evals

**Evals for the AI that ships inside the browser.**

Chrome and Edge ship language models behind web APIs: the Prompt API (Gemini
Nano, Gemma 4, Phi-4-mini), Summarizer, Writer, Rewriter, Translator and the
Decisions API (`DecisionModel`). You
can't download those models and test them somewhere else. The browser is the
only place they run, and they change with every browser release.

web-ai-evals runs your dataset through them in real Chrome and Edge, scores
the answers, and tells you when a browser update changes them:

- **Quality of built-in AI.** Accuracy, ROUGE-L, chrF, JSON validity, LLM
  judge or your own scorer, on your data, per browser channel.
- **Drift.** Each run records the browser, model and component versions.
  `diff` and `nightly` flag when a new Chrome changes the model or its scores.
  Runs check that each Chrome channel is the latest release, so the numbers
  are current.
- **Browser vs native.** Open-weight models (Transformers.js, WebLLM) can be
  scored anywhere. What only the browser shows is whether *the browser build*
  keeps that quality. Pair a browser backend with the same model run natively
  in Node, and the report shows the gap.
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

`init` writes an `evals.config.ts` that runs Gemini Nano and Chrome's
Summarizer on two of the bundled example suites:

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
  // Qwen2.5-0.5B in the page on Wasm, plus the same weights run natively in Node.
  ...withNativeReference(backend.transformers('onnx-community/Qwen2.5-0.5B-Instruct', { device: 'wasm', dtype: 'q4' })),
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
# exit 4: a browser failed to launch; the others ran and its cells are missing
npx web-ai-evals diff results/old.json results/new.json --fail-on-flags
npx web-ai-evals diff results/run.json --browsers chrome:chrome-canary
```

`web-ai-evals nightly` does all three on a schedule; see
[docs/self-hosted-runner.md](docs/self-hosted-runner.md).

### Fresh numbers on a Mac

`scripts/run-mac-benchmarks.sh` runs the whole showcase (built-in models in
Chrome and Edge Dev, Gemma 4 and Qwen3 in the page) on an Apple silicon Mac:
it checks the browsers, walks you through the one Edge flag, runs `doctor`
and the suites, builds `reports/<date>-<chip>/` and commits it on a branch for
you to push. `--limit 20` gives a quick pass first.

### From this repository

```sh
pnpm install && pnpm build
pnpm wae doctor --config showcase.config.ts
pnpm wae run --config evals.config.ts        # sentiment on Gemini Nano
pnpm wae run --config showcase.config.ts     # built-in AI vs WebLLM vs Transformers.js on four suites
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

| Backend | Adapter | Verified end to end |
|---|---|---|
| Prompt API (Gemini Nano, Chrome) | `prompt-api` | ✅ Chrome 158 Stable (latest, 2026-11-30) and 154, Linux, CPU backend; Chrome 155–156 and 159, macOS, Apple M4 Pro GPU |
| Prompt API (Phi-4-mini, Edge) | `prompt-api` | ⚠️ Edge Dev 160 on an Apple M4 Pro reported the Prompt API as available, then `create()` failed with "The device is unable to create a session"; not yet verified |
| Prompt API (Gemma 4 2B, Chrome flag) | `prompt-api` + `gemma4` preset | ✅ Chrome 155–156 and 159, macOS, Apple M4 Pro GPU; crashes without a GPU ([details](docs/browser-automation.md#gemma-4-as-the-built-in-model)) |
| Summarizer / Writer / Rewriter | `summarizer`, `writer`, `rewriter` | ✅ Summarizer on Chrome 158 and 154 (the `plain-text` issue from 154 is fixed in 158); Writer and Rewriter need the `writing-apis` flag preset |
| Translator | `translator` | ✅ Chrome 154 (fails on first use until Chrome installs the translation runtime; the runner retries — [details](docs/browser-automation.md#known-api-issues-seen-during-runs-chrome-154-stable-linux-cpu-backend)); ⚠️ Chrome 158 on the CPU-only Linux VM: `create()` succeeds but every `translate()` fails with `UnknownError`, ✅ Chrome 159 on an Apple M4 Pro (chrF 0.812) |
| Classifier (WebAI Studio extension polyfill) | `classifier` | ⚠️ needs the extension installed in the profile |
| Decisions API (`DecisionModel`) | `decision` + `decisions` preset | ✅ Chrome 158 Stable, Linux, CPU backend: `embedding-gemma-v1` and `language-model` (Gemini Nano) backends ([results](reports/2026-11-30-decisions-cpu/run.json)); Chrome 159, Apple M4 Pro: `embedding-gemma-v1` (`language-model` reports unavailable there) |
| Multi-Token Prediction (Gemma 4) | `mtp` preset | ✅ Chrome 159, Apple M4 Pro: 1.5–1.9× faster decoding at the same quality ([diff](reports/2026-11-30-m4-pro-2/mtp.md)); needs Gemma 4, so a GPU |
| WebLLM | `webllm` | ✅ Chrome 159, macOS, Apple M4 Pro GPU: Gemma 4 E2B and Qwen3 1.7B (WebLLM 0.2.88) on every suite. ⚠️ Earlier, on Chrome 156, Gemma 3 1B only loaded with `chatOpts: { sliding_window_size: -1 }` on WebLLM 0.2.85 and then returned empty answers for most summaries, a fault in WebLLM's Gemma 3 build ([details](docs/browser-automation.md#webllm-gemma-3-1b-on-0285)); SwiftShader loses the device |
| Transformers.js WebGPU | `transformers` + `device: webgpu` | ✅ Chrome 156, macOS, Apple M4 Pro GPU (Gemma 3 1B q4f16); needs a WebGPU adapter with `shader-f16`; no single model file can exceed 2 GB (Qwen3 1.7B q4 can't load; use q4f16) |
| Transformers.js Wasm | `transformers` + `device: wasm` | ✅ Chrome 154 (Qwen2.5-0.5B q4); Chrome 159, Apple M4 Pro (Qwen3 0.6B q4: identical answers to the Node reference on every example of every suite) |
| Transformers.js native reference (Bun) | `transformers` + `runtime: 'bun'` | ✅ Bun 1.4.4 (Qwen2.5-0.5B q4: identical answers to the Node reference on 30 of 30 examples) |
| Transformers.js native reference (Node) | `transformers` + `runtime: 'node'` | ✅ Node 24, ONNX Runtime for Node, CPU (Qwen2.5-0.5B q4: identical answers to Chromium 158 on Wasm on 30 of 30 examples, 7–11× faster) |
| Mock (deterministic, for tests) | `mock` | ✅ CI, in the page and natively |

"✅" means a full run on the browser and machine named in the row: the
repository's development environment, a 4-core Linux VM with 16 GB RAM and
**no GPU**, or an Apple M4 Pro (Metal GPU) for the GPU results. GPU backends are implemented against
the current APIs and report "unavailable" with a reason when the device can't
run them. See [the first report](#first-report) and
[docs/browser-automation.md](docs/browser-automation.md).

## Configuration

```ts
// evals.config.ts
import { backend, defineConfig, withNativeReference } from 'web-ai-evals';
import { allSuites } from 'web-ai-evals/suites';

export default defineConfig({
  name: 'built-in vs in-page',
  browsers: ['chrome', 'chrome-canary', { id: 'edge', channel: 'msedge-dev' }],
  backends: [
    backend.promptApi({ id: 'gemini-nano', browsers: ['chrome', 'chrome-canary'] }),
    backend.promptApi({ id: 'phi-4-mini', browsers: ['edge'] }),
    backend.summarizer({ create: { type: 'key-points' } }),
    backend.translator(),
    backend.webllm('gemma3-1b-it-q4f16_1-MLC'),
    ...withNativeReference(backend.transformers('onnx-community/gemma-3-1b-it-ONNX-GQA', { device: 'webgpu', dtype: 'q4f16' })),
  ],
  suites: allSuites,
  run: { timeoutMs: 120_000, retries: 1, repeats: 1, coldStarts: 0 },
});
```

`browsers` defaults to `['chrome']`. `backend.*` helpers build plain
`BackendSpec` objects (`{ id, kind, model?, device?, dtype?, options?,
generation?, browsers?, runtime?, reference? }`); write those by hand when you
need to. The config file is found automatically as
`evals.config.{ts,mts,js,mjs}`; pass `--config` for any other name.
`runEvals(config)` runs the same config from code.

**Bundled suites** (`web-ai-evals/suites`): `sentiment` (300 examples),
`summarization` (60), `extraction` (150) and `translation` (200), CC0-1.0.
See [suites/README.md](suites/README.md).

**Native backends** (`runtime: 'node'` or `runtime: 'bun'`) run once per
runtime, in a Node.js or Bun child process, under the browser id `node` or
`bun`: Transformers.js on ONNX Runtime for Node, and the mock backend. They
share the pipeline code and the timing code with the in-page runtime, so
differences come from the runtime and not the harness. A load or request that
overruns its timeout kills the child process, which is then replaced and the
backend reloaded, the way a hung page is replaced in a browser. Bun is found
on the `PATH`, or set `WAE_BUN` to its path; `withNativeReference(spec, {
runtime: 'bun' })` makes the reference a Bun run. A backend's `reference`
names the backend it is compared with in reports.

**Datasets** are JSONL files. Each line is
`{"id", "input", "expected"?, "meta"?}`. `input` is either a string or an object
`{ text, context?, sourceLanguage?, targetLanguage?, labels?, schema? }`.

**The task** decides how a backend is called:
- *Chat models* (Prompt API, WebLLM, Transformers.js) get a prompt rendered
  from the task's template.
- *Task APIs* (Summarizer, Translator, …) get the text directly.
- *The Decisions API* (`DecisionModel`) gets the task's questions as its
  schema and the text as input, and scores the options in one pass.

So one dataset can drive every kind of backend. Task types: `generate`,
`summarize`, `write`, `rewrite`, `translate`, `classify`, `extract` and
`decide`.

**Decision tasks** (`decide`) ask several questions about each example, as
the [Decisions API](https://github.com/explainers-by-googlers/decisions-api)
does: `boolean`, `choice` (one of `options`) or `score` (an ordered scale).
`expected` is an object keyed by question id:

```ts
{
  id: 'triage',
  dataset: './tickets.jsonl', // {"id": "1", "input": "I was charged twice…", "expected": {"category": "billing", "urgent": "false"}}
  task: {
    type: 'decide',
    questions: [
      { id: 'category', type: 'choice', prompt: 'Which team should handle this?', options: [{ label: 'billing' }, { label: 'technical' }] },
      { id: 'urgent', type: 'boolean', prompt: 'Does this need a response today?' },
    ],
  },
  scorers: [decisions()],
}
```

`backend.decisionModel()` answers it with `DecisionModel` (in Chrome 158 behind
the `decisions` preset). Its `backend` option picks `'embedding-gemma-v1'` (the
default) or `'language-model'` (the options scored by the built-in language
model). The Prompt API, WebLLM and Transformers.js answer the same questions
as JSON, constrained to the options where the runtime supports it, so one
dataset compares single-pass decisions with generation. `DecisionModel` also
serves `classify` tasks, as one choice question over the labels. The bundled
`triage` suite is a decision task.

**Scorers** come from `web-ai-evals/scorers`:

| Scorer | What it measures |
|---|---|
| `exactMatch` | Exact match |
| `contains` | Output contains the expected text |
| `regex` | Output matches a pattern |
| `rougeL` | Summarization overlap |
| `chrF` | Translation overlap |
| `jsonValid` | Output is valid JSON |
| `jsonSchema` | Output matches a JSON schema |
| `jsonFieldMatch` | Share of expected fields that match |
| `classification` | Accuracy, macro-F1 and invalid-label rate |
| `decisions` | `decide` tasks: share of questions answered right; per-question accuracy, MAE on score questions, and calibration of the Decisions API's probabilities (Brier score, expected calibration error, mean confidence) |
| `embeddingSimilarity` | Similarity via a Transformers.js embedder in Node |
| `llmJudge` | LLM-as-judge (Anthropic or an OpenAI-compatible API); the key is read from the environment |
| `custom(name, fn)` | Your own scoring function |

Reasoning models (Qwen3 and others) answer without thinking by default: the
chat template gets `enable_thinking: false` in Transformers.js and WebLLM, and a
leading `<think>…</think>` block is stripped from any output. Pass `thinking:
true` to `backend.transformers()` or `backend.webllm()` to measure them with
reasoning on.

Scoring runs in Node, so API keys never reach the page. To apply new scorers to
an existing run without launching a browser, run `web-ai-evals rescore`.

**Browser presets** turn on Chrome flags:

| Preset | Effect |
|---|---|
| `force-cpu` | Runs Gemini Nano on the CPU backend |
| `gemma4` | Runs every built-in API on Gemma 4 instead of Gemini Nano (`chrome://flags/#gemma4-for-built-in-ai`); give it its own browser id so it gets its own profile |
| `writing-apis` | Enables Writer, Rewriter and Proofreader |
| `sampling-mode` | Enables `samplingMode` on the Prompt API |
| `decisions` | Enables the Decisions API (`DecisionModel`, `chrome://flags/#decisions-api`). Only the API: the full flag also forces Gemma 4 onto the CPU for every built-in API |
| `mtp` | Multi-Token Prediction for built-in AI (`chrome://flags/#built-in-ai-mtp`), with the Gemma 4 and sampling-mode features it needs. The Summarizer uses it by default; the Prompt API only with `generation.samplingMode: 'most-predictable'`. Compare the same backends in a Gemma 4 browser without it to see what MTP changes |
| `unsafe-webgpu` | Enables WebGPU on Linux and software adapters |

## Metrics

Recorded for each example:

- output
- per-scorer score
- **time to first token**: the first streamed non-empty chunk
- **total latency**
- **tokens/second**: decode rate after the first output. The tokens and the
  interval come from the same events: per-token callbacks where the backend
  has them (Transformers.js), otherwise text chunks with the tokens
  already in the first chunk left out, so a streamer that buffers tokens
  before its first text doesn't inflate the rate. `tokensPerSecondBasis` says
  whether tokens or only chunks were counted, and `tokenCountSource` whether
  the token count was reported by the backend, re-tokenized, or taken from
  chunk counts
- status (`ok`, `error`, `timeout` or `unavailable`) and attempts
- JS heap

Recorded for each cell (suite × backend × browser):

- availability before loading and whether a download happened
- **cold start** (load time); `run.coldStarts` adds repeated cold starts, each
  in a fresh page
- the first example is tagged `cold`, later ones `warm`
- the **environment**:
  - browser name, channel and version (full version list), headless or not
  - OS, CPU, cores, RAM
  - WebGPU adapter info and features
  - backend, model id, dtype and device
  - built-in model version read from the profile (e.g. `v3Nano 2025.08.14.1358`)
  - flags

Recorded for each run: every browser's version and how it compares with the
latest release of its channel (`browsers[].freshness`: `latest`,
`behind-patch` or `behind-major`). Reports show a banner for older versions.

Computed in reports: **browser vs reference** for each backend with a
`reference`: the difference in the primary metric, the share of identical
outputs, the mean per-example score difference, and examples that failed only
in the browser.

Summaries count failed examples as 0, so a backend can't look better by
failing the hard ones.

The full schema is in [ADR 0001](docs/adr/0001-architecture.md) and
[packages/web-ai-evals/src/core/types.ts](packages/web-ai-evals/src/core/types.ts).

## CLI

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

`diff` flags changes to the built-in model version, scores that move by at
least 0.05, and latency or throughput that changes by ×1.5 or more. It works
between two runs (drift) or between two browsers in one run
(Stable vs Canary).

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

## Verification log

Everything below was run in a CPU-only Linux VM (4 cores, 16 GB) with Google
Chrome installed.

- **Milestone 1:** sentiment on the Prompt API in Playwright-launched Chrome 154
  with a persistent profile.
  - First run: Gemini Nano downloaded in 119 s; 40/40 examples OK; TTFT p50
    1.44 s.
  - Second run: availability `available`, no download, model loaded in 1.5 s.
- **Milestone 2:** Gemini Nano, Chrome's Summarizer and Translator APIs, and
  Transformers.js (Qwen2.5-0.5B on Wasm), all on the same four suites.
  - WebLLM and Transformers.js WebGPU are implemented and report *unavailable*
    (no WebGPU adapter). WebLLM on a SwiftShader adapter loses the device.
  - Report: [swissspidy.github.io/web-ai-evals](https://swissspidy.github.io/web-ai-evals/2026-09-29-cpu/)
    (source: [`reports/2026-09-29-cpu`](reports/2026-09-29-cpu)).
- **Milestone 3:** `web-ai-evals nightly` on Chrome Stable 154 and Beta 155,
  run on two consecutive "nights".
  - Both channels ship v3Nano 2025.08.14.1358, and neither night flagged
    anything.
  - Run-to-run noise on identical setups: up to 0.036 ROUGE-L (6 summaries)
    and 0.025 field accuracy (10 extractions).
  - A simulated model-version change flags every affected cell and exits 2.
  - Canary 156 couldn't install Nano here: Chrome requires 20 GB free, and
    `doctor` shows that reason. Example output:
    [`reports/nightly-example`](reports/nightly-example).
- **Chrome 158 refresh (2026-11-30):** the full built-in suites on Chrome
  158.0.8127.88 Stable, the latest release that day (`doctor` and the run
  both confirmed it), CPU backend:
  [report](https://swissspidy.github.io/web-ai-evals/2026-11-30-chrome158-cpu/)
  ([run file](reports/2026-11-30-chrome158-cpu/run.json)). Same Gemini Nano
  (v3Nano 2025.08.14.1358) as on Chrome 154. On the examples both runs
  share:
  - Gemini Nano: sentiment 0.917 vs 0.900 (59 of 60 answers identical),
    extraction 1.000 both, translation chrF 0.876 vs 0.860, summaries
    ROUGE-L 0.314 vs 0.319. Median latency 1.06 s vs 1.35 s on sentiment.
  - The **Summarizer API** improved from ROUGE-L 0.143 to 0.317 and from 27 s
    to 7 s per summary: Chrome 154 returned Markdown articles in
    `plain-text` mode; Chrome 158 returns plain one-sentence summaries.
  - The **Translator API** failed every example (see the status table).
  - On the full suites: sentiment 0.900 (300), extraction field accuracy
    0.973 (150), translation chrF 0.772 (200), summaries ROUGE-L 0.300 (60);
    Summarizer 0.317.
- **Decisions API (2026-11-30):** the new `triage` suite (60 support
  tickets: category, urgent yes/no, frustration 0–4) and sentiment (300), on
  Chrome 158.0.8127.88 Stable, CPU backend:
  [report](https://swissspidy.github.io/web-ai-evals/2026-11-30-decisions-cpu/)
  ([run file](reports/2026-11-30-decisions-cpu/run.json)).

  | Backend | Triage | Category | Urgent | Frustration (exact / MAE) | Sentiment | Median latency (triage / sentiment) |
  |---|---|---|---|---|---|---|
  | Decisions API, `embedding-gemma-v1` | 0.494 | 0.767 | 0.483 | 0.233 / 1.24 | 0.767 | 92 ms / 88 ms |
  | Decisions API, `language-model` (Gemini Nano) | 0.628 | 0.767 | 0.900 | 0.217 / 0.96 | 0.903 | 4.4 s / 1.7 s |
  | Prompt API, Gemini Nano, JSON-schema output | **0.722** | **0.817** | 0.833 | **0.517 / 0.60** | 0.900 (earlier run) | 2.5 s total |

  - EmbeddingGemma is ~50× faster, but on `urgent` it scores below always
    answering "no" (0.75), and its score questions are close to chance.
  - Its probabilities are overconfident: mean confidence 0.70, expected
    calibration error 0.21 (`language-model`: 0.90 and 0.27).
  - On a single question (sentiment), the `language-model` backend matches
    the Prompt API; on several questions at once, the Prompt API with a JSON
    schema is better and faster.
- **Apple M4 Pro (2026-11-30):** the whole showcase on Chrome
  159.0.8154.34 (newer than the Stable release of the day, 158.0.8127.89; 159 was
  rolling out) and Edge Dev 160.0.4416.0, run with `scripts/run-mac-benchmarks.sh`:
  [report](https://swissspidy.github.io/web-ai-evals/2026-11-30-m4-pro-2/)
  ([summary](reports/2026-11-30-m4-pro-2/summary.md),
  [MTP diff](reports/2026-11-30-m4-pro-2/mtp.md),
  [run file](reports/2026-11-30-m4-pro-2/run.json)).

  | Backend | Sentiment | Summaries (ROUGE-L) | Extraction | Translation (chrF) | Triage | Decode tokens/s |
  |---|---|---|---|---|---|---|
  | Gemini Nano (GPU) | **0.933** | 0.320 | 0.970 | **0.820** | 0.683 | ~50 |
  | Gemma 4, built in (`gemma4` preset) | 0.883 | 0.323 | 0.982 | 0.791 | 0.683 | ~95 |
  | Gemma 4 + Multi-Token Prediction, greedy | 0.880 | 0.331 | 0.982 | 0.803 | 0.689 | 106–180 |
  | Summarizer API (Nano / Gemma 4 / Gemma 4 + MTP) | | 0.349 / 0.331 / **0.354** | | | | |
  | Translator API | | | | 0.812 (4 ms per sentence) | | |
  | Decisions API, EmbeddingGemma | 0.763 | | | | 0.483 | 29 ms per answer |
  | Gemma 4 E2B, WebLLM | 0.600 | 0.272 | **0.985** | 0.716 | **0.728** | ~30 |
  | Qwen3 1.7B, WebLLM | 0.780 | 0.339 | 0.953 | 0.606 | 0.239 | ~82 |
  | Qwen3 0.6B, Transformers.js Wasm | 0.353 | 0.305 | 0.923 | 0.467 | 0.000 | ~8 |

  - **Multi-Token Prediction** speeds up Gemma 4's decoding 1.5–1.9× on longer
    outputs (extraction 95 → 180 tokens/s, 529 → 349 ms per answer; triage
    96 → 148) at the same quality: every score moved by 0.007 or less, except
    the Summarizer (+0.022). It only applies to greedy sampling
    (`samplingMode: 'most-predictable'`) and to the Summarizer.
  - **Gemma 4 vs Gemini Nano:** about twice the decode speed, better extraction,
    a little lower on sentiment and translation. The run recorded the Gemma 4
    rows as "v3Nano" (Chrome 159 keeps Gemma 4 where the version check didn't
    look; fixed for later runs) and the Edge rows with Chromium's version. Both
    labels were corrected in the run file from data it recorded, with a note.
  - **The Translator API works on the Mac** (chrF 0.812, the same as asking
    Nano to translate) — it failed every example in the Linux container.
  - **Browser vs native:** Qwen3 0.6B on Transformers.js Wasm gave the same
    output as natively in Node on every example of every suite.
  - Gemma 4 E2B on WebLLM answers "neutral" to most of the sentiment examples
    (207 of 300). The small Qwen3 models struggled with the three-question
    triage prompt: answers biased to "urgent", or made-up keys (0.6B). The
    `decide` prompt now puts the text first and shows the JSON shape to answer
    in. On all 60 tickets (Linux, CPU): Qwen3 1.7B 0.278 → 0.611, Qwen3 0.6B
    0.000 → 0.572, Gemini Nano 0.722 → 0.672 (its output is already held to a
    JSON schema; it answers "urgent" better and frustration worse).
  - **Didn't run:** Qwen3 1.7B on Transformers.js WebGPU (its q4 file is
    2.15 GB, over the browser's 2 GB buffer limit; the showcase now uses
    q4f16); Phi-4-mini (Edge reported the Prompt API as available, then
    couldn't create a session); the Decisions API's `language-model` backend
    (unavailable on the Mac's GPU model; it ran on the CPU backend in Linux).
- **Milestone 4:** promptfoo 0.123 → provider → Chrome → Gemini Nano,
  [`nano-smoke.yaml`](examples/promptfoo/nano-smoke.yaml)
  passes 3/3. The Harbor assessment is in [docs/harbor.md](docs/harbor.md).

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
  while changesets are pending and publishes to npm when it is merged.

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

## First report

**[Read it on GitHub Pages](https://swissspidy.github.io/web-ai-evals/2026-09-29-cpu/)**
(source: [`reports/2026-09-29-cpu/`](reports/2026-09-29-cpu)). It compares Gemini Nano,
Chrome's Summarizer and Translator APIs, and Qwen2.5-0.5B on Transformers.js
Wasm across all four suites, in Chrome 154 on a CPU-only machine. A second run
on an Apple M4 Pro adds Gemini Nano on the GPU and Gemma 4 on the full
suites (Chrome 156).

Headline results:
- Gemini Nano matches or beats the 0.5B in-page model on every suite
  (sentiment 0.900 vs 0.767, translation chrF 0.860 vs 0.496).
- Gemini Nano is 2–9× faster on CPU.
- Chrome's Translator API matches Gemini Nano on translation (chrF 0.854 vs
  0.860) at 20 ms per sentence instead of 1.8 s.
- Chrome's Summarizer API misbehaves with `format: "plain-text"` (fixed in
  Chrome 158, see the [Chrome 158 refresh](#verification-log)).
- On the M4 Pro, Gemma 4 is worse than Gemini Nano at sentiment (0.867 vs
  0.940), all of it on the hard sarcasm and negation items, and level on
  summaries, extraction and translation. Nano reaches the first token sooner
  (136 ms vs 866 ms on sentiment); Gemma 4 streams faster (106 vs 55 tokens/s
  on summaries).
- Gemini Nano is 4–9× faster per example on the M4 Pro's GPU than on the
  CPU-only machine.
- Gemma 3 1B in the page (Transformers.js on WebGPU) is faster than Gemini
  Nano on the M4 Pro (89 ms vs 151 ms per sentiment example) but scores lower
  on sentiment (0.717 vs 0.940), extraction and translation.
- The same Gemma 3 1B model on WebLLM scores below its Transformers.js run on
  every suite and returns empty answers for 46 of 60 summaries, with every
  window setting tried. Transformers.js gets the same prompt tokens and Gemma 2
  2B on WebLLM summarizes normally, so the fault is in WebLLM's Gemma 3 build.

Phi-4-mini is still to be measured; see [reports/README.md](reports/README.md)
for how to add it.

**Headless:** the Prompt API and Summarizer work in Chrome's new headless mode
once the model is in the profile, with timings matching headful.

## Licenses

- Code: Apache-2.0.
- Datasets in `suites/`: written for this project, CC0-1.0.
- Models are downloaded from their publishers at run time and never
  redistributed. Their own terms apply:
  - Gemini Nano: Google's Generative AI Prohibited Use Policy and the Chrome
    terms
  - Phi-4-mini: MIT
  - Gemma: the Gemma Terms of Use
  - Qwen2.5: Apache-2.0
