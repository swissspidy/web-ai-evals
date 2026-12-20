# Configuration

A config is a TypeScript (or JavaScript) module that default-exports
`defineConfig({ … })`. It names the browsers to launch, the backends to run in
them, the suites to run on those backends, and how to run them.

```ts
// evals.config.ts
import { backend, defineConfig, withNativeReference } from 'web-ai-evals';
import { allSuites } from 'web-ai-evals/suites';

export default defineConfig({
  name: 'built-in vs in-page',
  browsers: ['chrome', 'chrome-canary', { id: 'edge', channel: 'msedge-dev' }],
  backends: [
    backend.promptApi({ id: 'gemini-nano', browsers: ['chrome', 'chrome-canary'] }),
    backend.promptApi({ id: 'edge-builtin', browsers: ['edge'] }),
    backend.summarizer({ create: { type: 'key-points' } }),
    backend.translator(),
    backend.webllm('gemma-4-E2B-it-q4f16_1-MLC'),
    ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'webgpu', dtype: 'q4' })),
  ],
  suites: allSuites,
  run: { timeoutMs: 120_000, retries: 1, repeats: 1, coldStarts: 0 },
});
```

Every suite runs on every backend that supports its task, in every browser
the backend is allowed in: suite × backend × browser. Each of those is a
*cell* in the run file.

The config file is found automatically as `evals.config.{ts,mts,js,mjs}` in
the current directory; pass `--config` for any other name. Node 24+ strips
TypeScript types natively, so no build step is needed. If your package is
CommonJS, name the file `.mts` (`web-ai-evals init` does this for you).
`runEvals(config)` runs the same config from code.

## Config shape

| Field | Type | Default | What it does |
|---|---|---|---|
| `name` | `string` | | Name of the run; `nightly` compares runs with the same name |
| `browsers` | `Array<BrowserConfig \| channel>` | `['chrome']` | Browsers to run the backends in |
| `backends` | `BackendSpec[]` | | The models and APIs to compare; see [Backends](#backends) |
| `suites` | `SuiteConfig[]` | | Datasets, tasks and scorers; see [Suites](#suites) |
| `run` | `RunOptions` | | Timeouts, retries, repeats; see [Run options](#run-options) |
| `notes` | `string[]` | | Free-form notes copied into the run file |

## Browsers

`browsers` defaults to `['chrome']` (Chrome Stable). An entry is either a
channel name or a full browser config. Channels are Playwright's:
`chrome`, `chrome-beta`, `chrome-dev`, `chrome-canary`, `msedge`,
`msedge-beta`, `msedge-dev`, `msedge-canary`, and `chromium` (Playwright's
bundled Chromium, which has no built-in AI; set `WAE_CHROMIUM_EXECUTABLE` to
use another Chromium binary).

```ts
browsers: [
  'chrome',
  { id: 'chrome-gemma4', channel: 'chrome', presets: ['gemma4'] },
  { id: 'chrome-cpu', channel: 'chrome', presets: ['force-cpu'], headless: true },
],
```

| Field | Default | What it does |
|---|---|---|
| `id` | the channel | Unique id, used for the profile directory and in reports |
| `channel` | | One of the channels above |
| `headless` | `false` | Headful by default: built-in AI is not guaranteed in headless mode ([details](browser-automation.md#headless)) |
| `presets` | | Chrome flag presets, see below |
| `args` | | Extra command-line arguments |
| `enableFeatures` | | Added to `--enable-features` |
| `disableFeatures` | | Added to `--disable-features` (on top of the harmless defaults kept from Playwright) |
| `executablePath` | | Browser binary to launch instead of the channel's |
| `profileDir` | `<profilesDir>/<id>` | Persistent profile directory |
| `proxy` | `$HTTPS_PROXY` | HTTP(S) proxy for the browser; `false` disables it |

Each browser id gets its own persistent profile, by default under
`~/.cache/web-ai-evals/profiles/<id>`, so a model is downloaded once. Two
entries for the same channel with different ids (for example Gemini Nano and
Gemma 4) get separate profiles and can be compared in one run.

### Browser presets

Presets turn on Chrome flags:

| Preset | Effect |
|---|---|
| `force-cpu` | Runs Gemini Nano on the CPU backend |
| `gemma4` | Runs every built-in API on Gemma 4 instead of Gemini Nano (`chrome://flags/#gemma4-for-built-in-ai`); give it its own browser id so it gets its own profile |
| `writing-apis` | Enables Writer, Rewriter and Proofreader |
| `sampling-mode` | Enables `samplingMode` on the Prompt API |
| `decisions` | Enables the Decisions API (`DecisionModel`, `chrome://flags/#decisions-api`). Only the API: the full flag also forces Gemma 4 onto the CPU for every built-in API |
| `mtp` | Multi-Token Prediction for built-in AI (`chrome://flags/#built-in-ai-mtp`), with the Gemma 4 and sampling-mode features it needs. The Summarizer uses it by default; the Prompt API only with `generation.samplingMode: 'most-predictable'`. Compare the same backends in a Gemma 4 browser without it to see what MTP changes |
| `unsafe-webgpu` | Enables WebGPU on Linux and software adapters |

Presets only help on machines that meet Chrome's requirements; they can't
make an unsupported device run Gemini Nano. The features each preset enables
are listed in [`FLAG_PRESETS`](../packages/web-ai-evals/src/runner/browsers.ts).
What the runner changes in Playwright's default switches, and why, is in
[Automating built-in AI with Playwright](browser-automation.md).

## Backends

`backend.*` helpers build plain `BackendSpec` objects (`{ id, kind, model?,
device?, dtype?, options?, generation?, browsers?, runtime?, reference? }`);
write those by hand when you need to. Every kind, what it needs and which
tasks it serves is in the [backend reference](backends.md).

| Helper | Kind | Notes |
|---|---|---|
| `backend.promptApi(opts?)` | `prompt-api` | Chrome's Prompt API (Gemini Nano, or Gemma 4 with the `gemma4` preset) or Edge's (Aion Instruct) |
| `backend.summarizer(opts?)` | `summarizer` | Takes `create: { type, length, format }` |
| `backend.writer(opts?)` | `writer` | Needs the `writing-apis` preset |
| `backend.rewriter(opts?)` | `rewriter` | Needs the `writing-apis` preset |
| `backend.translator(opts?)` | `translator` | |
| `backend.decisionModel(opts?)` | `decision` | The Decisions API; needs the `decisions` preset in Chrome 158. See [Decision tasks](#decision-tasks) |
| `backend.classifier(opts?)` | `classifier` | The Classifier API polyfill from the WebAI Studio extension |
| `backend.webllm(model, opts?)` | `webllm` | WebLLM (MLC) on WebGPU, e.g. `webllm('gemma-4-E2B-it-q4f16_1-MLC')` |
| `backend.transformers(model, opts?)` | `transformers` | Transformers.js, e.g. `transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm' })` |
| `backend.claude(model, opts?)` | `cloud` | Claude through the Anthropic API, e.g. `claude('claude-opus-5-5', { effort: 'low' })`. See [Cloud models](backends.md#cloud-models) |
| `backend.gemini(model, opts?)` | `cloud` | A Gemini model through the Gemini API |
| `backend.openai(model, opts?)` | `cloud` | An OpenAI-compatible Chat Completions API (`baseUrl` for other providers and local servers) |
| `backend.mock(opts?)` | `mock` | Deterministic fake backend for tests and dry runs |

### Options every helper takes

| Option | What it does |
|---|---|
| `id` | Label in reports. Defaults come from the kind (`prompt-api`, `summarizer`, …) or the model (`Qwen3-0.6B-wasm`, `gemma3-1b-it-q4f16_1-webllm`) |
| `browsers` | Only run in these browser ids, e.g. the Prompt API as `edge-builtin` only in Edge |
| `generation` | [Generation options](#generation-options) |
| `reference` | Compare against this backend id in the *Browser vs reference* section of reports |
| `repeats` | Override `run.repeats` for this backend (e.g. `3` for stochastic built-in models, `1` for slow deterministic references) |

The built-in API helpers (`promptApi`, `summarizer`, `writer`, `rewriter`,
`translator`, `decisionModel`, `classifier`) also take:

- `create`: passed to `LanguageModel.create()`, `Summarizer.create()` and so
  on, for example `backend.summarizer({ create: { type: 'tldr', length: 'short', format: 'plain-text' } })`;
- `options`: any other adapter options (for example `inputLanguages`,
  `outputLanguage`).

`backend.decisionModel()` also takes `backend` (`'embedding-gemma-v1'`, the
default, or `'language-model'`) and `inputLanguages`. Its default id is
`decisions`, or `decisions-<backend>` when a backend is given.

`backend.webllm(model, opts)` also takes `options` (passed to WebLLM, e.g.
`{ chatOpts: { context_window_size: 4096 } }`; `chatOpts` overrides the
model's `mlc-chat-config.json`) and `thinking`.

`backend.transformers(model, opts)` also takes:

| Option | Default | What it does |
|---|---|---|
| `device` | `'webgpu'` in the browser, `'cpu'` natively | `'webgpu'`, `'wasm'`, `'webnn'`; `'cpu'` natively |
| `dtype` | `'q4'` | Quantization, e.g. `'q4'`, `'q4f16'`, `'fp32'` |
| `pipeline` | `'text-generation'` | `'text-generation'`, `'summarization'`, `'translation'`, `'text2text-generation'` or `'zero-shot-classification'` |
| `pipelineOptions` | | Extra options for `pipeline()` |
| `thinking` | `false` | Let reasoning models think before answering |
| `runtime` | `'browser'` | `'node'` or `'bun'` runs it natively instead of in the browsers |

### Native backends and `withNativeReference`

**Native backends** (`runtime: 'node'` or `runtime: 'bun'`) run once per
runtime, in a Node.js or Bun child process, under the browser id `node` or
`bun`: Transformers.js on ONNX Runtime for Node, and the mock backend. They
share the pipeline code and the timing code with the in-page runtime, so
differences come from the runtime and not the harness. A load or request that
overruns its timeout kills the child process, which is then replaced and the
backend reloaded, the way a hung page is replaced in a browser. Bun is found
on the `PATH`, or set `WAE_BUN` to its path. A backend's `reference` names
the backend it is compared with in reports.

`withNativeReference(spec, native?)` pairs a browser backend with a native
run of the same model and dtype, and points the browser backend at it as its
reference. It returns `[browserSpec, nativeSpec]`; spread it into `backends`:

```ts
backends: [
  // Qwen3 0.6B in the page on Wasm, plus the same weights run natively in Node.
  ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),
],
```

It works for the `transformers` and `mock` kinds. The reference runs in Node
by default; `withNativeReference(spec, { runtime: 'bun' })` makes it a Bun
run. `native.id` and `native.device` (default `'cpu'`) override the
reference's id (default: the browser id with `-native` or `-bun` in place of
the device suffix) and device. Native Transformers.js needs the
`@huggingface/transformers` package installed in your project.

### Generation options

`generation` sets default generation options for a backend:

| Option | What it does |
|---|---|
| `maxTokens` | Output token limit |
| `temperature` | Sampling temperature |
| `topK` | Top-k sampling |
| `topP` | Top-p sampling |
| `samplingMode` | Prompt API only (`sampling-mode` preset): e.g. `'most-predictable'` for greedy decoding, which Multi-Token Prediction needs |

Web pages can't set the Prompt API's `temperature` or `topK` (they are
extension-only), so the Prompt API adapter passes them only with
`options: { passSamplingParams: true }`. Set
`options: { responseConstraint: false }` to stop the Prompt API from
constraining output to the task's JSON schema.

### Thinking

Reasoning models (Qwen3 and others) answer without thinking by default.
Transformers.js passes `enable_thinking: false` to the chat template. WebLLM
0.2.89 implements `enable_thinking: false` by prepending a literal
`<think>\n\n</think>\n\n` to the assistant turn, so the WebLLM adapter sends it
only for `Qwen3` / `Qwen3.5` and `MiniCPM5` models (or when `thinking` is set
explicitly) to avoid corrupting other models' prompts such as Gemma 4. Leading
`<think>…</think>` and Gemma 4 `<|channel>thought…<channel|>` blocks are
stripped from outputs. Pass `thinking: true` to `backend.transformers()` or
`backend.webllm()` to measure reasoning models with thinking on.

## Suites

A suite is a dataset, a task and the scorers to apply:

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

| Field | What it does |
|---|---|
| `id` | Suite id, used in reports and `--suites` |
| `dataset` | A JSONL path relative to the config file, or the examples inline (handy for a first try, or for examples generated in code) |
| `task` | How backends are called; see [Tasks](#tasks) |
| `scorers` | At least one; the first is the primary quality metric in reports. See [Scorers and metrics](scorers.md) |
| `backends` | Backend ids to run this suite on. Defaults to every backend that supports the task |
| `limit` | Only run the first N examples |
| `license`, `description` | Recorded in the run file |

**Bundled suites** (`web-ai-evals/suites`): `sentiment` (300 examples),
`summarization` (100), `extraction` (150), `translation` (200) and `triage`
(150, a decision task), CC0-1.0. `allSuites` holds the first four; add
`triage` yourself. Spread a suite to change its limit or scorers
(`{ ...sentiment, limit: 20 }`). See
[suites/README.md](../suites/README.md).

### Datasets

**Datasets** are JSONL files. Each line is
`{"id", "input", "expected"?, "meta"?}`. `input` is either a string or an object
`{ text, context?, sourceLanguage?, targetLanguage?, labels?, schema? }`:

| Input field | Used for |
|---|---|
| `text` | The text to work on |
| `context` | Summarizer and Writer `context`, or extra prompt context |
| `sourceLanguage`, `targetLanguage` | Translation |
| `labels` | Candidate labels for classification |
| `schema` | JSON schema the output must follow (extraction, structured output) |

`expected` is the reference output: a label, a reference text, a JSON value,
or an array of acceptable references. `meta` is free-form (the bundled suites
tag hard examples with `"meta": {"difficulty": "hard"}`).

### Tasks

**The task** decides how a backend is called:

- *Chat models* (Prompt API, WebLLM, Transformers.js) get a prompt rendered
  from the task's template.
- *Task APIs* (Summarizer, Translator, …) get the text directly.
- *The Decisions API* (`DecisionModel`) gets the task's questions as its
  schema and the text as input, and scores the options in one pass.

So one dataset can drive every kind of backend. Task types: `generate`,
`summarize`, `write`, `rewrite`, `translate`, `classify`, `extract` and
`decide`. Which backend serves which task type is in the
[backend reference](backends.md#task-support).

| Task field | What it does |
|---|---|
| `type` | One of the task types above |
| `prompt` | Prompt template for chat backends. `{{text}}`, `{{context}}`, `{{labels}}`, `{{sourceLanguage}}`, `{{targetLanguage}}`, `{{sourceLanguageName}}`, `{{targetLanguageName}}` and `{{schema}}` are replaced. Task APIs ignore it |
| `system` | System prompt for chat backends |
| `labels` | Default labels for `classify` tasks |
| `labelDescriptions` | `classify` tasks: descriptions of the labels, used by the Decisions API |
| `sourceLanguage`, `targetLanguage` | Default language pair for `translate` tasks |
| `responseSchema` | Ask chat backends to constrain output to this JSON schema where supported |
| `apiOptions` | Task API options, e.g. `{ type: 'tldr', length: 'short' }` for the Summarizer |
| `questions` | `decide` tasks: the questions asked about every example |

### Decision tasks

**Decision tasks** (`decide`) ask several questions about each example, as
the [Decisions API](https://github.com/explainers-by-googlers/decisions-api)
does: `boolean`, `choice` (one of `options`) or `score` (an ordered scale,
`options` from lowest to highest). `expected` is an object keyed by question
id (the expected label; a number for `score` questions):

```ts
import { decisions } from 'web-ai-evals/scorers';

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
model; in Chrome 158–160 it needs the `force-cpu` preset). The Prompt API, WebLLM and Transformers.js answer the same questions
as JSON, constrained to the options where the runtime supports it, so one
dataset compares single-pass decisions with generation. `DecisionModel` also
serves `classify` tasks, as one choice question over the labels. The bundled
`triage` suite is a decision task.

## Scorers

**Scorers** come from `web-ai-evals/scorers`: `exactMatch`, `contains`,
`regex`, `rougeL`, `chrF`, `wordCount`, `jsonValid`, `jsonSchema`,
`jsonFieldMatch`, `classification`, `decisions`, `embeddingSimilarity`,
`llmJudge` and `custom(name, fn)`. Each is described, with its options and
the metrics it adds, in [Scorers and metrics](scorers.md).

Scoring runs in Node, so API keys never reach the page. To apply new scorers to
an existing run without launching a browser, run `web-ai-evals rescore`.

## Run options

| Option | Default | What it does |
|---|---|---|
| `timeoutMs` | `120_000` | Per-example timeout |
| `loadTimeoutMs` | 60 min | Model load timeout, including the download |
| `retries` | `1` | Retries for examples that errored or timed out |
| `repeats` | `1` | Times each example is run (warm) |
| `coldStarts` | `0` | Extra cold starts to measure per cell, each in a fresh page |
| `warmup` | `0` | Examples to run and discard before measuring (e.g. shader warm-up) |
| `port` | `47831` | Fixed port for the page runtime. A fixed origin keeps in-page model caches valid |
| `profilesDir` | `~/.cache/web-ai-evals/profiles` | Where the browser profiles live |
| `outDir` | `./results` | Where run files go, relative to the config |
| `checkLatest` | `true` | Check each Chrome and Edge channel against its latest release (via their public version APIs) and record the result |
| `requireLatest` | `false` | Skip a browser that is a major version behind its channel's latest release, so stale numbers never get published (same as `--require-latest`) |

`requireLatest` turns the version check on regardless of `checkLatest`;
`WAE_NO_VERSION_CHECK=1` turns both off.

## Environment variables

| Variable | What it does |
|---|---|
| `WAE_BUN` | Path to the Bun binary for `runtime: 'bun'` backends (default: `bun` on the `PATH`) |
| `WAE_CHROMIUM_EXECUTABLE` | Chromium binary for the `chromium` channel |
| `WAE_CACHE_DIR` | Cache directory for native Transformers.js models (default: `~/.cache/web-ai-evals/transformers`) |
| `WAE_NO_VERSION_CHECK=1` | Skip the latest-release check |
| `HTTPS_PROXY` | Passed to the browser as its proxy unless `proxy: false` |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | Keys for [`llmJudge`](scorers.md#llmjudge) and the [cloud backends](backends.md#cloud-models) (the variable name is configurable) |
| `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) | Key for `backend.gemini()` |
| `GITHUB_STEP_SUMMARY`, `GITHUB_OUTPUT` | In GitHub Actions, `run`, `diff` and `nightly` append a Markdown summary to the job summary, and `nightly` writes `run-file=<path>` to the step outputs |
| `DEBUG` | Print stack traces for CLI errors; `DEBUG=pw:browser` shows Chrome's stderr |
