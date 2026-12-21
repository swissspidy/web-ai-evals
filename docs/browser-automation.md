# Automating built-in AI with Playwright

What it takes to run Chrome's built-in AI (Prompt API, Summarizer, Translator,
…) from Playwright, and what the runner does for you. Verified with
Google Chrome 154.0.8037.57 on Linux (Ubuntu 24.04) and Playwright 1.63,
September 2026.

## Use branded Chrome, with a persistent profile

- Gemini Nano is delivered by Chrome's **component updater**. Playwright's
  bundled Chromium (and Chrome for Testing) doesn't have it, so launch Google
  Chrome with `channel: 'chrome' | 'chrome-beta' | 'chrome-dev' | 'chrome-canary'`.
  Edge uses `msedge*` channels.
- The model (about 4 GB) lives in the profile directory under
  `OptGuideOnDeviceModel/<version>/`. The runner keeps one persistent profile
  per browser id, by default in `~/.cache/web-ai-evals/profiles/<id>`, so the
  download happens once.
- In-page runtimes cache per origin (Cache API, IndexedDB, OPFS). The runner
  therefore serves the page runtime from a **fixed origin**,
  `http://127.0.0.1:47831`. Changing the port throws away the WebLLM and
  Transformers.js caches.

## Playwright's default switches break built-in AI

Playwright launches Chromium with switches that are sensible for web testing but
fatal here. `packages/web-ai-evals/src/runner/browsers.ts` removes them with
`ignoreDefaultArgs` and re-adds the harmless part:

| Default switch | Effect on built-in AI |
|---|---|
| `--disable-features=…,OptimizationHints,Translate,…` | Disables the on-device model service. `LanguageModel.create()` fails with *"Unable to create a text session because the service is not running"* and `chrome://on-device-internals` stays at *"Device performance class: Loading…"*. |
| `--disable-component-update` | The model component is never downloaded. |
| `--disable-background-networking` | The model manifest isn't fetched. |
| `--disable-field-trial-config` | Removed so the browser behaves like a user's install. |
| `--disable-extensions` | Blocks extension polyfills, such as WebAI Studio's `Classifier`. |
| `--optimization-guide-performance-class=8` | Added in Playwright 1.66 ([microsoft/playwright#43992](https://github.com/microsoft/playwright/issues/43992)) to skip the on-device model benchmark. Forces `kGpuBlocked` (8), writes it into `Local State` with `performance_class_gpu_id: "0:0:"` and the current browser version, and silently pushes Chrome onto the CPU model (`nano_v3_cpu_component`) while blocking GPU-only models like Gemma 4. |

Chrome uses the last occurrence of a switch. The runner's own
`--disable-features=` and `--enable-features=` are appended after Playwright's
defaults, so they win. If a profile was already launched once with
`--optimization-guide-performance-class=8` (leaving `performance_class: 8` and
`performance_class_gpu_id: "0:0:"` in `Local State`), `launchBrowser` enables
`OnDeviceModelFetchPerformanceClassEveryStartup` on the next launch so the
browser re-runs its own hardware check instead of reusing the cached override.
Both `doctor` and `run` also warn if a browser with a real GPU (and no
`force-cpu` preset) resolves to a CPU model component or `performance_class` 8.

## User activation

`LanguageModel.create()` (and `Summarizer.create()` and the others) needs
transient user activation while the model is `downloadable` or `downloading`.
The page runtime has a `#wae-activate` button. The runner arms a load, then
clicks the button with a trusted Playwright click, so downloads start without
a human.

## Per-session sampling seeds

In Chrome 160, `LanguageModel.create()` and `Summarizer.create()` bind a
sampling seed to the created instance. Calling `base.clone()` repeatedly on the
same `LanguageModel`, or calling `summarize()` repeatedly on the same
`Summarizer`, produces byte-identical outputs even in the default `balanced`
mode — while a fresh `create()` draws a new seed and produces different wording
(0.0% identical summaries across 3 repeats for `gemini-nano`, `gemma4-builtin`,
`chrome-summarizer` and `gemma4-summarizer`; `most-predictable` and
`gemma4-summarizer` with MTP remain 100.0% identical). When `repeats > 1`,
`runCell` unloads and recreates the session between repeats for `prompt-api`,
`summarizer`, `writer` and `rewriter` (keeping the model warm in the browser)
so repeat statistics measure real cross-session variance rather than a reused
seed. In Edge Dev 161, `Aion-1.1-Instruct` remained 99–100% identical across
fresh sessions and separate browser launches (only `sum01`, immediately after
warmup, differed between repeat 1 and repeats 2–3).

## Model version

JavaScript can't read the built-in model version. The runner reads it from
the profile:

- `OptGuideOnDeviceModel/<component version>/manifest.json`: the
  `BaseModelSpec` field holds the base model name and version, for example
  `v3Nano` and `2025.06.30.1229` (GPU) or `2025.08.14.1358` (CPU). When
  `Local State`'s asset ledger requests a specific Nano version that is present
  on disk, that version is picked over newer leftover folders.
- `OptGuideManifestModel/<asset hash>/<version>/manifest.json`: Chrome models
  installed by the manifest broker, such as Gemma 4.
- `EdgeLLMOnDeviceModel/<asset hash>/<version>/manifest.json` (plus
  `EdgeLLMRuntime/<version>/` and `EdgeOptimizationGuideModelsManifest/<version>/`):
  Microsoft Edge's built-in model, for example `Aion-1.1-Instruct` `2026.12.19.1`.
- `Local State` → `optimization_guide.on_device`: the performance class, VRAM
  and the requested asset, for example
  `nano_v3_cpu_component 2025.8.21.1028`.
- `TranslateKit/lib/<version>/` and `TranslateKit/models/<pair>/<version>/`
  (plus the older `TranslateKit/<version>/` and `TranslateKit<Pair>/<version>/`
  layout) for Chrome's Translator API, and
  `EdgeTranslateKitLanguagePack/<pack>/<version>/` for Edge's (multilingual NMT
  packs, e.g. `en-af` covers Germanic languages including German). Neither runs
  on the foundational LLM.
- For the Decisions API, the `language-model` backend tracks the foundational
  on-device language model above, while embedding backends track
  `AIEmbeddings/<version>/` (EmbeddingGemma 300M),
  `OptimizationGuideModelsManifest` and any embedding/decision assets in the
  manifest ledger.

All of this is recorded in `environment.backend` for every cell. Run diffs
flag changes to it.

## CPU-only machines

Chrome can run Gemini Nano on the CPU when the device has **at least 16 GB RAM
and at least 4 cores**. On a machine without a usable GPU, Chrome may still
pick the GPU asset. The model process then crashes, and after a few crashes
Chrome blocks the version: *"The model process crashed too many times for this
version"*.

Enable the `force-cpu` preset (`--enable-features=OnDeviceModelForceCpuBackend`)
on such machines. Chrome then downloads the CPU asset (`nano_v3_cpu_component`)
and runs on the CPU. The crash counter is stored in `Local State` at
`optimization_guide.on_device.model_crash_count`. Reset it with the button in
`chrome://on-device-internals` → Broker State, or delete the profile.

Measured on a 4-core Xeon VM with 16 GB RAM and no GPU (Chrome 154, CPU
backend):

- Loading from the profile takes about 1.5 to 3 s.
- The first download took about 2 minutes.
- Sentiment classification takes about 1.4 s TTFT per example.

## Gemma 4 as the built-in model

Chrome 154 has a flag, `chrome://flags/#gemma4-for-built-in-ai` ("Gemma 4 for
Built-in AI"), that switches every built-in API (Prompt, Summarizer, Writer, …)
from Gemini Nano to Gemma 4. Behind the flag are two features:
`AIApiFoundationalModel:model_version/v4` and `OptimizationGuideManifestBroker`.
The `gemma4` preset turns both on.

Use it with a separate browser id, for example `chrome-gemma4` as in
`showcase.config.ts`. Each browser id gets its own profile, so Gemini Nano and
Gemma 4 can be compared in one run.

What we saw on Chrome 154 (Linux, 4-core VM, no GPU):

- **Download works.** The model is `gemma4-2b-it`, base version
  2026.06.10.0000, component 2026.8.7.929, about 2.4 GB. The manifest broker
  stores it under `OptGuideManifestModel/<asset hash>/<version>/`, not
  `OptGuideOnDeviceModel/`. The runner reads both layouts, so Gemma 4 cells
  record the right model and version.
- **Chrome is willing to run it.** `chrome://on-device-internals` shows
  `prompt_api_gemma4` as Available and a `gemma4_cpu_model` on the CPU backend.
- **It doesn't run without a GPU.** Every `create()` fails with "The device is
  unable to create a session to run the model". The model service aborts while
  it initializes: SIGILL on a deliberate `ud1` trap, just after
  `litert::ml_drift::CreateDelegate` in `libLiteRtWebGpuAccelerator.so`. So
  LiteRT always sets up its WebGPU accelerator, even for the CPU model, and
  aborts when there is no GPU adapter. A software adapter (the `unsafe-webgpu`
  preset, SwiftShader) aborts the same way.
- **`availability()` misleads here too.** It returns `available` for every
  task, so the failure only shows up when `create()` is called.
- **Chrome stops retrying.** After three crashes Chrome refuses to load the
  version. `web-ai-evals doctor` prints the crash count and flags this.

On a GPU it works. Measured on an Apple M4 Pro (macOS, Metal, 48 GB) with
Chrome 155 and 156, same model and component versions as above:

- `create()` succeeds and loads from the profile in about 1.4 s. Chrome reports
  performance class 5 and 0 crashes.
- On the full suites (710 examples, Chrome 156.0.8078.12), Gemma 4 is worse
  than Gemini Nano at sentiment: accuracy 0.867 vs 0.940, 95% CI of the
  difference −0.107 to −0.040. The gap is in the hard examples (0.743 vs 0.879
  on 140 items with sarcasm, negation or understatement; 0.975 vs 0.994 on the
  rest). Gemma 4 answers in the right format; it misreads the sarcasm.
- Summaries, extraction and translation are level: ROUGE-L 0.318 vs 0.319,
  field accuracy 0.977 vs 0.970, chrF 0.804 vs 0.823 (every interval includes
  zero).
- Gemini Nano reaches the first token sooner (136 ms vs 866 ms on sentiment).
  Gemma 4 streams faster once it starts (106 vs 55 tokens/s on summaries).

The numbers are in the [first report](https://github.com/swissspidy/web-ai-evals/tree/2234bfb/reports/2026-09-29-cpu).
By Chrome 160.0.8195.45 (`gemma4 2026.12.4.1031`), the sentiment TTFT lag was
gone (114 ms median vs 159 ms for Gemini Nano); see the
[2026-12-20–21 M4 Pro results](results.md#apple-m4-pro-showcase-2026-12-2021).

## Headless

Checked with Chrome 154 on Linux. Once the model is in the profile, the Prompt
API and Summarizer work in Chrome's new headless mode (`headless: true`, no X
server). Timings matched headful: sentiment TTFT p50 was 1.28 s headless and
1.30 s headful on the same machine.

The first download was done headful (under Xvfb) and is not re-verified in
headless mode. Headful stays the default because that's how users run the
APIs. Headless results are recorded with `browser.headless: true`, so they
stay separate in reports and diffs.

## Known API issues seen during runs (Chrome 154 Stable, Linux, CPU backend)

- **Summarizer ignores `format: "plain-text"`.**
  - With `type: "tldr"` it returned Markdown news articles (12 of 12), 2–3×
    longer than the input, with invented placeholders ("[Region Name]").
  - With `type: "key-points"`, 7 of 12 outputs were lists of questions about
    the article.
  - `key-points` with the default Markdown format behaved correctly.
- **Translator fails on first use, with misleading errors.** In a profile
  that has never translated, `Translator.create()` starts installing the
  TranslateKit runtime and the language pack, then fails immediately instead
  of waiting for them.
  - The error is either "Unable to create translator for the given source
    and target language" or "The translation service count exceeded the
    limitation".
  - The second message is misleading. In Chromium it means either that more
    than 10 origins are using the translation service
    (`TranslationAPIMaxServiceCount`), or that the translation installer
    isn't ready yet. Here it was the second.
  - This is not a cloud rate limit: the Translator runs on-device, so cooling
    down or clearing the cache doesn't apply.
  - Once both components are installed, `create()` succeeds. The runner
    retries a Translator load every 15 s, with a fresh user activation, while
    it sees these errors. Verified on a fresh profile: one failed attempt, then
    success.
  - `availability()` keeps returning `downloadable` even after both
    components are installed and translation works.

## Chrome 158 Stable in a Linux container (2026-11-30)

- **The Summarizer's `plain-text` problem is fixed.** The same `tldr` /
  `plain-text` options now return one-sentence plain summaries (ROUGE-L 0.317
  vs 0.143 on Chrome 154).
- **Translator: `create()` succeeds, every `translate()` fails** with
  "UnknownError: Other generic failures occurred.", in a sandboxed CPU-only
  Linux container (Chrome running as root with `--no-sandbox`).
  - TranslateKit 2025.11.24.0 and the `de`–`en` pack 2024.10.8.1 are
    installed (`chrome://on-device-translation-internals` shows it), and the
    library's dependencies resolve. Reinstalling the pack fetched the same
    version and changed nothing.
  - `translate()` and `translateStreaming()` fail alike, with or without an
    abort signal. `chrome://crashes` lists crashes from the runs: the
    translation process dies.
  - One fresh-browser call out of about ten succeeded. Not reproducible, so
    not a fix.
  - The cause is unknown. Chrome 154 translated fine on the same kind of VM,
    and the container runs Chrome as root without its sandbox, but neither
    pins it down. A run on a desktop (`scripts/run-mac-benchmarks.sh`) adds
    another data point; it changes the OS and hardware too, so it can't
    isolate the cause on its own.

## WebLLM: Gemma 3 1B on 0.2.85

WebLLM 0.2.85 can't load its own prebuilt `gemma3-1b-it-q4f16_1-MLC`. The
model record sets `context_window_size: 4096`, the model's
`mlc-chat-config.json` sets `sliding_window_size: 512`, and WebLLM refuses a
config where both are positive (`WindowSizeConfigurationError`, seen on an
Apple M4 Pro with Chrome 156). The showcase config passed
`options: { chatOpts: { sliding_window_size: -1 } }`; the WebLLM adapter hands
`chatOpts` to `CreateMLCEngine`, which applies it after the model record.
Prompts in these suites are well under 1,000 tokens.

With that setting the model loads (1.5 s from the cache on an M4 Pro) and runs
every example, but the answers are worse than the same model on Transformers.js:
WebLLM ends its answer at the first token (`<end_of_turn>`) for 46 of 60
summaries and 5 of 200 translations, and 6 of 150 extraction answers run to the
token limit on whitespace. Eleven of the 14 summaries it does write begin
"Please provide a summary of the article", as if the article weren't there.
Sentiment and translation scores are lower too.

What's been ruled out:

- **The prompt.** WebLLM's reported prompt token counts match Gemma 3's chat
  template token for token, and Transformers.js, given the same template,
  summarizes all 60 articles.
- **The window setting.** A diagnostic run
  ([`run-m4pro-webllm-diag.json`](https://github.com/swissspidy/web-ai-evals/blob/2234bfb/reports/2026-09-29-cpu/run-m4pro-webllm-diag.json),
  summaries only) tried two other settings. Keeping the 512-token sliding window
  (`context_window_size: -1, attention_sink_size: 0`) and matching the `cs1k`
  model library's 1k prefill chunks (`prefill_chunk_size: 1024`; the model
  config says 8192) both give the same 46 empty answers.
- **WebLLM in general.** Gemma 2 2B on WebLLM uses the same chat format
  and needs no window override. Through the same harness it summarizes all 60
  articles (ROUGE-L 0.303, level with Gemma 3 on Transformers.js at 0.304)
  ([`run-m4pro-webllm-gemma2.json`](https://github.com/swissspidy/web-ai-evals/blob/2234bfb/reports/2026-09-29-cpu/run-m4pro-webllm-gemma2.json)).

The same run recorded Gemma 3's real first-token probabilities. Where it ends
its answer at once, `<end_of_turn>` gets a median probability of 0.93 (0.50 to
1.00); "Please" and "Okay" share most of the rest, and "The", which starts
Transformers.js's summaries, gets almost nothing. The model behaves as if the
article weren't in the prompt. So the fault is in WebLLM 0.2.85's Gemma 3
build (its model library or converted weights), not in this project's setup
or in WebLLM as a whole. The report shows the scores with that caveat.

Upstream fixed Gemma 3's sliding-window/global-attention handling in
[WebLLM 0.2.87](https://github.com/mlc-ai/web-llm/pull/878) (closing
[mlc-ai/web-llm#873](https://github.com/mlc-ai/web-llm/issues/873)), and
WebLLM 0.2.89 sets `sliding_window_size: -1` in its prebuilt record. Re-tested
on 2026-12-20 with WebLLM 0.2.89 on Chrome 160.0.8195.45 (Apple M4 Pro, no
`chatOpts` override) across the same 60 summaries (`sum01`–`sum60`): **60/60
succeeded with 0 empty answers**, ROUGE-L **0.292** (95% CI 0.275–0.310, up from
0.051; 39.8 words, 72 ms TTFT p50, 70.9 tokens/s), in line with the earlier
Transformers.js WebGPU run (0.304). `gemma3-1b-it-q4f16_1-MLC` and the
temporary `WAE_WEBLLM_DIAG` flag were removed from `showcase.config.ts`; to
inspect first-token logprobs on any WebLLM backend, pass
`options: { logprobs: 5 }` (with `temperature: 1` and `topP: 1e-5`, since
WebLLM computes logprobs after temperature).

## Networks with TLS-intercepting proxies

The runner passes `$HTTPS_PROXY` to the browser; set `proxy: false` to disable
that. Chrome on Linux trusts only its NSS store (`~/.pki/nssdb`), not the
system CA bundle, so a proxy CA has to be added there with
`certutil -A -d sql:$HOME/.pki/nssdb -n <name> -t C,, -i ca.crt`. The
component updater only works through proxies that allow HTTPS `CONNECT`.

## Debugging

- `web-ai-evals doctor --config <file>` prints the WebGPU adapter, the built-in
  AI globals and each backend's availability for every browser in a config.
- `chrome://on-device-internals` shows the device performance class, the
  manifest criteria (VRAM, disk, RAM), asset download progress and the reason
  a use case is unavailable. On Chrome 154 it has to be enabled first from
  `chrome://chrome-urls`.
- `DEBUG=pw:browser` shows Chrome's stderr. Add
  `--enable-logging=stderr --v=1` to the browser `args` for more detail.
