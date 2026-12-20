# Backends

A backend is one model behind one API: Chrome's Prompt API, the Summarizer,
WebLLM with a given model, and so on. Each backend has a `kind`, which picks
the adapter that calls it. Built-in AI and the in-page runtimes run inside
the page in every configured browser; Transformers.js and the mock backend
can also run natively in Node or Bun as a reference. Cloud models (Claude,
Gemini, OpenAI-compatible APIs) run once per run, from Node, as the bar the
on-device models are measured against and the model a site escalates to.

Backends are listed in a config's `backends`, usually with the `backend.*`
helpers; the [configuration reference](configuration.md#backends) has every
helper and option. This page lists what each kind needs and which tasks it
serves.

## Overview

| Kind | Helper | Runs in | Needs |
|---|---|---|---|
| `prompt-api` | `backend.promptApi()` | Chrome (Gemini Nano, Gemma 4), Edge (Aion Instruct) | A machine that meets the built-in model's requirements; the `gemma4` preset for Gemma 4 |
| `summarizer` | `backend.summarizer()` | Chrome | Same as Gemini Nano |
| `writer` | `backend.writer()` | Chrome | `writing-apis` preset |
| `rewriter` | `backend.rewriter()` | Chrome | `writing-apis` preset |
| `translator` | `backend.translator()` | Chrome | A language pair on the task or example |
| `classifier` | `backend.classifier()` | Chrome with the WebAI Studio extension | The extension installed in the profile |
| `decision` | `backend.decisionModel()` | Chrome 158+ | `decisions` preset |
| `webllm` | `backend.webllm(model)` | Any Chromium browser | A WebGPU adapter (with `shader-f16` for f16 models) |
| `transformers` | `backend.transformers(model)` | Any Chromium browser, Node, Bun | WebGPU (`device: 'webgpu'`), nothing (`'wasm'`), WebNN (`'webnn'`); natively the `@huggingface/transformers` package |
| `cloud` | `backend.claude(model)`, `backend.gemini(model)`, `backend.openai(model)` | Node (browser id `cloud`) | An API key in an environment variable; `@anthropic-ai/sdk` for Claude |
| `mock` | `backend.mock()` | Any browser, Node, Bun | Nothing |

Every backend reports its availability before it loads (`available`,
`downloadable`, `downloading` or `unavailable`, with a reason).
`web-ai-evals doctor` prints it for every suite and backend, so you can see
what a machine can run before you run it. A backend that is unavailable gets
a cell with that reason instead of results.

## Task support

| Kind | `generate` | `summarize` | `write` | `rewrite` | `translate` | `classify` | `extract` | `decide` |
|---|---|---|---|---|---|---|---|---|
| `prompt-api` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `summarizer` | | ✅ | | | | | | |
| `writer` | | | ✅ | | | | | |
| `rewriter` | | | | ✅ | | | | |
| `translator` | | | | | ✅ | | | |
| `classifier` | | | | | | ✅ | | |
| `decision` | | | | | | ✅ | | ✅ |
| `webllm` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `transformers` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `cloud` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| `mock` | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

A suite runs on every backend that supports its task, unless the suite lists
`backends`. Unsupported pairs produce no cell.

Chat models (`prompt-api`, `webllm`, `transformers`, `cloud`) get a prompt rendered
from the task's template and answer every task type, `decide` included (as
JSON). Task APIs get the text directly. The Decisions API gets the task's
questions as its schema.

## Built-in AI

Chrome's built-in models need a GPU with 4 GB+ of VRAM, or 16 GB of RAM and 4
CPU cores (with the `force-cpu` preset), and 22 GB of free disk space
([Chrome's requirements](https://developer.chrome.com/docs/ai/get-started#hardware)).
The model is downloaded once into the browser's persistent profile. Use
Google Chrome, not Playwright's bundled Chromium, which has no built-in model;
[Automating built-in AI with Playwright](browser-automation.md) has the
details.

### `prompt-api`

The Prompt API (`LanguageModel`): Gemini Nano in Chrome, Gemma 4 in Chrome
with the `gemma4` preset, Aion Instruct in Edge (which replaced Phi-4-mini;
Edge Dev or Canary with "Prompt API for on-device language model" enabled in
`edge://flags`; not available on Linux).

- Each example gets a fresh context: the adapter clones a base session that
  holds the task's `system` prompt.
- Input and output languages default to English plus the task's languages;
  set `options.inputLanguages` and `options.outputLanguage` to override.
- With a JSON schema (`input.schema` or the task's `responseSchema`), the
  output is constrained with `responseConstraint`. Turn it off with
  `options: { responseConstraint: false }`.
- `generation.samplingMode` needs the `sampling-mode` preset (or `mtp`).
  `temperature` and `topK` are extension-only on the web and are passed only
  with `options: { passSamplingParams: true }`.
- `create` options go to `LanguageModel.create()`.

```ts
backend.promptApi({ id: 'gemini-nano', browsers: ['chrome'] }),
backend.promptApi({ id: 'gemma4', browsers: ['chrome-gemma4'] }), // browser with presets: ['gemma4']
backend.promptApi({ id: 'edge-builtin', browsers: ['edge'] }),
```

### `summarizer`, `writer`, `rewriter`

The [writing assistance APIs](https://github.com/webmachinelearning/writing-assistance-apis).
Each serves one task type: `summarize`, `write` or `rewrite`. Writer and
Rewriter need the `writing-apis` preset.

- The example's `input.context` is passed as the API's `context`.
- `create` options (for example `{ type: 'tldr', length: 'short', format: 'plain-text' }`)
  and the task's `apiOptions` go to `create()`.
- Languages default to English (`options.inputLanguages`,
  `options.outputLanguage`).

### `translator`

The [Translator API](https://github.com/webmachinelearning/translation-api).
Serves `translate` tasks; the task or each example needs `sourceLanguage` and
`targetLanguage`. One translator is created per language pair and reused.
The first use in a profile installs the translation runtime and can fail
with misleading errors until it is ready; the runner retries the load every
15 s ([details](browser-automation.md#known-api-issues-seen-during-runs-chrome-154-stable-linux-cpu-backend)).

### `classifier`

The Classifier API, as implemented by the WebAI Studio extension polyfill.
Chrome has no native implementation. Serves `classify` tasks; install the
extension in the browser's profile. `options.question` changes the question
asked (default "Which label best describes the text?"). The label's
confidence and probabilities are kept in `extra`.

### `decision`

The [Decisions API](https://github.com/explainers-by-googlers/decisions-api)
(`DecisionModel`): single-pass, on-device scoring of developer-defined
questions (`boolean`, `choice`, `score`), with calibrated probabilities and a
confidence per question. In Chrome 158 it is behind
`chrome://flags/#decisions-api`; the `decisions` preset enables just the API.

- Serves `decide` tasks (the task's questions) and `classify` tasks (one
  choice question over the labels, with `labelDescriptions` as option
  descriptions).
- `backend.decisionModel({ backend })` picks the DevTrial backend:
  `'embedding-gemma-v1'` (the default) or `'language-model'` (the options
  scored by the Prompt API's model). In Chrome 158–160 the `language-model`
  backend only runs on Chrome's CPU backend: with the on-device model on the
  GPU it reports `unavailable`, so add the `force-cpu` preset.
- The structured result is kept in `extra.decision`, so the
  [`decisions` scorer](scorers.md#decisions) can measure calibration.

## In-page runtimes

### `webllm`

[WebLLM](https://github.com/mlc-ai/web-llm) (MLC) on WebGPU, with a model id
from WebLLM's `prebuiltAppConfig` (or your own `options.appConfig`).

- Needs a WebGPU adapter with the features the model requires; `q4f16`
  models need `shader-f16`. On Linux or with software adapters, the
  `unsafe-webgpu` preset enables WebGPU, but SwiftShader loses the device.
- `options.chatOpts` overrides the model's `mlc-chat-config.json`, for
  example `{ sliding_window_size: -1 }`
  ([why](browser-automation.md#webllm-gemma-3-1b-on-0285)).
- With a JSON schema, output is constrained with WebLLM's `response_format`;
  `options: { responseFormat: false }` turns that off.
- `thinking: true` lets reasoning models think; see
  [Thinking](configuration.md#thinking).
- The model is cached per origin, which is why the page runtime has a fixed
  port.

### `transformers`

[Transformers.js](https://huggingface.co/docs/transformers.js) on ONNX
Runtime. The `device` picks where it runs:

| Device | Runs in | Needs |
|---|---|---|
| `webgpu` (default in the browser) | The page | A WebGPU adapter; `shader-f16` for f16 dtypes (`q4f16`, `fp16`) |
| `wasm` | The page | Nothing: runs on the CPU in any Chromium |
| `webnn` | The page | WebNN (`navigator.ml`) |
| `cpu` with `runtime: 'node'` | A Node.js child process | `@huggingface/transformers` installed in your project |
| `cpu` with `runtime: 'bun'` | A Bun child process | Bun on the `PATH` (or `WAE_BUN`) and `@huggingface/transformers` |

- In the browser, no single model file can exceed 2 GB (one `ArrayBuffer`);
  pick a smaller dtype, for example `q4f16`. Natively there is no such limit.
- `pipeline` picks the Transformers.js pipeline: `text-generation` (default,
  chat models), `summarization`, `translation`, `text2text-generation` or
  `zero-shot-classification`.
- The in-page and native runs share the pipeline and timing code, so a native
  run of the same model and dtype is a reference for what the browser build
  should produce. `withNativeReference()` sets that up
  ([details](configuration.md#native-backends-and-withnativereference)).
- Native runs cache downloaded models under `~/.cache/web-ai-evals/transformers`
  (override with `WAE_CACHE_DIR`) instead of inside `node_modules`, so package
  updates do not wipe the cache.
- ONNX Runtime's Wasm is served from the runner's own origin, not a CDN.

```ts
backend.transformers('onnx-community/gemma-3-1b-it-ONNX-GQA', { device: 'webgpu', dtype: 'q4f16' }),
...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),
...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm' }), { runtime: 'bun' }),
```

## Cloud models

```ts
backend.claude('claude-opus-5-5', { effort: 'low', prices: { 'claude-opus-5-5': { input: 4, output: 20 } } }),
backend.gemini('gemini-helium', { effort: 'low' }),
backend.openai('gpt-model-id'),                                         // OpenAI, key in OPENAI_API_KEY
backend.openai('llama3', { baseUrl: 'http://localhost:11434/v1' }),     // any OpenAI-compatible server
```

Optional, for comparison: a cloud model on the same suites puts the built-in,
in-page and cloud models in one report, showing how much quality the cloud
adds on each task and what it costs in time and money. Nothing calls a cloud
API unless a config lists one of these backends; each call is billed by the
provider. The showcase config only adds them with `WAE_CLOUD=1` (or `WAE_CLOUD=gemini` / `WAE_CLOUD=claude` for one provider). They get the same prompts as the other chat
models, with the task's JSON schema as structured output, and run once per
run as the browser id `cloud` (`--browsers cloud` selects them).

| Option | What it does |
|---|---|
| `effort` | How hard the model thinks: Claude's `output_config.effort`, Gemini's `thinkingLevel` (`low`, `medium`, `high`; higher levels map to `high`), `reasoning_effort` for OpenAI-compatible APIs. Omitted: the API's default |
| `prices` | USD per million tokens (`input`, `output`, `cacheRead`, `cacheWrite`), one price or a table keyed by model id; each answer then records `costUsd`. The same shape as [Belay](https://github.com/swissspidy/belay)'s `prices` |
| `apiKeyEnv` | The environment variable holding the key. Defaults: `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`, or an `ant auth login` profile), `GEMINI_API_KEY` (or `GOOGLE_API_KEY`), `OPENAI_API_KEY` |
| `baseUrl` | Another endpoint: an OpenAI-compatible provider or local server, a proxy |
| `maxTokens` | Output token limit, thinking included. Falls back to `generation.maxTokens`, then 16,000: reasoning models think before they answer, so a small limit can cut the answer off |
| `structuredOutput` | `false` sends the prompt without the JSON schema |
| `fallbacks` | Claude: `false` turns off server-side refusal fallbacks (on by default: a declined request is re-run on a fallback model in the same call, which is recorded in `servedBy` and priced at its own rates) |
| `body` | Extra fields merged into the request body |

`generation` applies too: `maxTokens` (see above), and `temperature`,
`topP` and `topK` for Gemini and OpenAI-compatible APIs (`topK` only Gemini).
Claude gets no sampling settings: current Claude models reject them.

Keys are never part of a backend's options: options are saved in the run
file, and a config with an `apiKey` option on any backend is refused. Without a key, the
backend is unavailable and its cells say which variable to set; add the key
and amend the run with `--retry`. Claude needs the `@anthropic-ai/sdk`
package in your project.

Each answer records the tokens it used (thinking included, which is billed
as output), `thinkingTokens`, the model that answered (`servedBy`) and, with
`prices`, `costUsd`. Latency includes the network and the provider's queue,
so it varies more than on-device numbers.

## `mock`

A deterministic backend for tests and dry runs, in the page or natively
(`runtime: 'node'` or `'bun'`). It streams words with a fixed delay.
Classification picks the first label mentioned in the text; everything else
echoes the input (or `options.output`). Options simulate failures:
`unavailable`, `failLoads` (with `loadError`), `loadDelayMs`, `delayMs`, and
per-example `failOn`, `hangOn`, `stopOn`, `blockOn`, `exitOn` (lists of
example ids). [`examples/smoke.config.ts`](../examples/smoke.config.ts) runs it
in headless Chromium.

## Status

| Backend | Adapter | Verified end to end |
|---|---|---|
| Prompt API (Gemini Nano, Chrome) | `prompt-api` | ✅ Chrome 158 Stable (latest, 2026-11-30) and 154, Linux, CPU backend; Chrome 155–156 and 159–160, macOS, Apple M4 Pro GPU |
| Prompt API (Aion Instruct, Edge) | `prompt-api` | ✅ Edge Dev 160 (`Aion-1.1-Instruct` `2026.10.2.1`, formerly mislabeled `phi-4-mini`), macOS, Apple M4 Pro, on every suite ([results](../reports/m4-pro/run.json)). A first run failed with "The device is unable to create a session" while the model was still being set up; a later run in the same profile worked |
| Prompt API (Gemma 4 2B, Chrome flag) | `prompt-api` + `gemma4` preset | ✅ Chrome 155–156 and 159–160, macOS, Apple M4 Pro GPU; crashes without a GPU ([details](browser-automation.md#gemma-4-as-the-built-in-model)) |
| Summarizer / Writer / Rewriter | `summarizer`, `writer`, `rewriter` | ✅ Summarizer on Chrome 158 and 154 (the `plain-text` issue from 154 is fixed in 158); Writer and Rewriter need the `writing-apis` flag preset |
| Translator | `translator` | ✅ Chrome 154 (fails on first use until Chrome installs the translation runtime; the runner retries — [details](browser-automation.md#known-api-issues-seen-during-runs-chrome-154-stable-linux-cpu-backend)); ⚠️ Chrome 158 on the CPU-only Linux VM: `create()` succeeds but every `translate()` fails with `UnknownError`, ✅ Chrome 159 on an Apple M4 Pro (chrF 0.812) |
| Classifier (WebAI Studio extension polyfill) | `classifier` | ⚠️ needs the extension installed in the profile |
| Decisions API (`DecisionModel`) | `decision` + `decisions` preset | ✅ Chrome 158 Stable, Linux, CPU backend: `embedding-gemma-v1` and `language-model` (Gemini Nano) backends ([results](../reports/linux-cpu/run.json)); Chrome 159–160, Apple M4 Pro: `embedding-gemma-v1` on the GPU, and `language-model` with the `force-cpu` preset ([results](../reports/m4-pro/run.json); it reports unavailable on the GPU) |
| Cloud models (Claude, Gemini, OpenAI-compatible) | `cloud` | ⚠️ Tested against recorded streaming responses of each API; not yet run against the live APIs |
| Multi-Token Prediction (Gemma 4) | `mtp` preset | ✅ Chrome 159–160, Apple M4 Pro: 1.7–1.9× faster decoding on triage and extraction (1.4× on summaries, 1.1× on translation) at the same quality ([diff](../reports/m4-pro/mtp.md)); needs Gemma 4, so a GPU |
| WebLLM | `webllm` | ✅ Chrome 159–160, macOS, Apple M4 Pro GPU: Gemma 4 E2B and Qwen3 1.7B on every suite (triage refreshed on Chrome 160). ⚠️ Earlier, on Chrome 156, Gemma 3 1B only loaded with `chatOpts: { sliding_window_size: -1 }` on WebLLM 0.2.85 and then returned empty answers for most summaries, a fault in WebLLM's Gemma 3 build ([details](browser-automation.md#webllm-gemma-3-1b-on-0285)); SwiftShader loses the device |
| Transformers.js WebGPU | `transformers` + `device: webgpu` | ✅ Chrome 156 (Gemma 3 1B q4f16) and Chrome 160 (Qwen3 0.6B q4 on triage: 60/60 identical to the Node reference, 94.6 tokens/s), macOS, Apple M4 Pro GPU; needs a WebGPU adapter with `shader-f16` for f16 dtypes; no single model file can exceed 2 GB (Qwen3 1.7B q4 can't load), and creating the ONNX Runtime Web session for Qwen3 1.7B q4f16 failed with `std::bad_alloc` in runs on Chrome 159–160, M4 Pro, though the same weights run natively |
| Transformers.js Wasm | `transformers` + `device: wasm` | ✅ Chrome 154 (Qwen2.5-0.5B q4); Chrome 159–160, Apple M4 Pro (Qwen3 0.6B q4: identical answers to the Node reference on every example of every suite; triage refreshed on Chrome 160) |
| Transformers.js native reference (Bun) | `transformers` + `runtime: 'bun'` | ✅ Bun 1.4.4 (Qwen2.5-0.5B q4: identical answers to the Node reference on 30 of 30 examples) |
| Transformers.js native reference (Node) | `transformers` + `runtime: 'node'` | ✅ Node 24, ONNX Runtime for Node, CPU (Qwen2.5-0.5B q4: identical answers to Chromium 158 on Wasm on 30 of 30 examples, 7–11× faster) |
| Mock (deterministic, for tests) | `mock` | ✅ CI, in the page and natively |

"✅" means a full run on the browser and machine named in the row: the
repository's development environment, a 4-core Linux VM with 16 GB RAM and
**no GPU**, or an Apple M4 Pro (Metal GPU) for the GPU results. GPU backends are implemented against
the current APIs and report "unavailable" with a reason when the device can't
run them. See [the results log](results.md) and
[Automating built-in AI with Playwright](browser-automation.md).
