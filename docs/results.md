# Results

Every number in this repository comes from a run file under
[`reports/`](../reports), and every report is published on
[GitHub Pages](https://swissspidy.github.io/web-ai-evals/). This page is the
log of those runs: what was measured, on which machine and browser, and what
it showed. The *Status* table in the [backend reference](backends.md#status)
summarizes it per backend.

## Reports: one per machine

Each machine has one report that grows over time, so every model on it can be
compared on the same examples:

- **[Apple M4 Pro](https://swissspidy.github.io/web-ai-evals/m4-pro/)**
  ([`reports/m4-pro`](../reports/m4-pro)): every browser and model of the
  showcase (fresh 2026-12-20–21 run on Chrome 160.0.8195.45 and Edge Dev
  161.0.4465.0, plus a `gemini-helium` cloud reference).
- **[CPU-only Linux VM](https://swissspidy.github.io/web-ai-evals/linux-cpu/)**
  ([`reports/linux-cpu`](../reports/linux-cpu)): archived 2026-11-30 snapshot
  of the built-in APIs on Chrome 158.0.8127.88's CPU backend (pre-expansion
  60-item `summarization` and `triage`).

When a model or browser fails, or the config changes, the report is amended
rather than replaced: `wae run --resume run.json --retry` runs the missing
cells, the failed ones and the ones that no longer match the config (a changed
dataset, example count, task or backend setting) into the same run file, and keeps
the rest. `wae merge` folds a run made separately on the same machine into it.
On a Mac, `scripts/run-mac-benchmarks.sh` does all of it: run it again and it
amends `reports/<chip>/`. The entries below say when each part of a report was
measured; a run file's notes say what was merged or corrected.

## Errata for earlier runs (2026-12-20)

A pre-0.2.0 audit turned up five measurement and labeling issues affecting the
historical entries below (all fixed before the 2026-12-20–21 M4 Pro run):

- **Edge's `phi-4-mini` label was stale.** Edge Dev 160.0.4416.0 in the
  2026-12-01 and 2026-12-14–15 runs was actually serving `Aion-1.1-Instruct`
  `2026.10.2.1`, not Phi-4-mini. The runner now reads Edge's
  `EdgeLLMOnDeviceModel` manifest (plus `EdgeLLMRuntime` and
  `EdgeTranslateKitLanguagePack`), and `showcase.config.ts` names the backend
  `edge-builtin` so silent model swaps stay visible.
- **Earlier `gemma4-e2b-webllm` scores were degraded by a harness bug.** The
  WebLLM adapter sent `extra_body.enable_thinking: false` to every model, which
  caused WebLLM to prepend `<think>\n\n</think>\n\n` to Gemma 4 E2B's prompt
  and biased it heavily toward `"neutral"` on sentiment (0.600) and lower
  scores on summarization (0.272) and translation (0.716). It is now sent only
  for models that use `<think>` blocks (Qwen3/3.5, MiniCPM5) or when `thinking`
  is explicitly configured. On the fresh run, Gemma 4 E2B jumps to 0.873
  sentiment, 0.318 summarization (0.325 on `sum01`–`sum60`) and 0.813
  translation, tying built-in Gemma 4 on all five suites.
- **Five pre-fix `tokens/s` cells in `reports/linux-cpu/`.** Five cells from
  the 2026-11-30 Chrome 158 snapshot lacked `tokensPerSecondBasis` and included
  inflated pre-fix throughput (e.g. `chrome-summarizer` 96.9, `sentiment`
  `gemini-nano` 70.4, plus `summarization` 13.2, `extraction` 12.5 and
  `translation` 15.6). Those five `tokensPerSecond` values were stripped (with
  a note in `run.json`; `triage/gemini-nano` at 12.2 tokens/s had
  `basis: "tokens"` and was kept), and the archived report was re-rendered with
  95% CIs before expanding `summarization` and `triage`.
- **Playwright 1.66 forced Chrome onto the CPU model.** `playwright-core` 1.66
  added `--optimization-guide-performance-class=8` (`kGpuBlocked`,
  [microsoft/playwright#43992](https://github.com/microsoft/playwright/issues/43992)),
  which gets cached in `Local State` and silently pushes Chrome onto
  `nano_v3_cpu_component` (~26–28 vs ~45–50 tokens/s). The runner now strips
  that default switch, triggers a one-time hardware re-check on poisoned
  profiles, and warns when a GPU browser lands on a CPU asset. (It did not
  affect the published 2026-11-30 or 2026-12-20–21 runs, which were checked
  against `nano_v3_gpu_component`.)
- **Per-session sampling seeds on built-in generative APIs.** In Chrome 160,
  `LanguageModel.clone()` and repeated `Summarizer.summarize()` calls reuse the
  instance's sampling seed, making repeated runs look 100% identical even in
  `balanced` mode. The runner now unloads and recreates built-in generative
  sessions between repeats (`prompt-api`, `summarizer`, `writer`, `rewriter`).
  In the 2026-12-20–21 M4 Pro run below, all 19 non-greedy built-in cells were
  re-run with fresh sessions per repeat (for example, `triage/gemini-nano`
  moved from 0.704 on a single seed to 0.732 across three fresh sessions).
  `most-predictable` was checked separately across fresh `LanguageModel.create()`
  calls on 3 summaries in all three Chrome profiles and was 3/3 identical.

## Apple M4 Pro showcase (2026-12-20–21)

The current [Apple M4 Pro report](https://swissspidy.github.io/web-ai-evals/m4-pro/)
([summary](../reports/m4-pro/summary.md), [MTP diff](../reports/m4-pro/mtp.md),
[doctor](../reports/m4-pro/doctor.txt), [run file](../reports/m4-pro/run.json),
run id `2026-12-20T21-29-40-f049a8`) is a fresh, single-version run on an Apple
M4 Pro (14 cores, 48 GB RAM, macOS 27.3, Metal GPU) with **Chrome
160.0.8195.45**, **Edge Dev 161.0.4465.0** and **Node.js 26.13.1**, both
browsers confirmed current for their channels (`--require-latest`).

- **Expanded suites (900 examples):** `sentiment` (300), `summarization` (100,
  appended `sum61`–`sum100`), `extraction` (150), `translation` (200) and
  `triage` (150, appended `t061`–`t150`). Difficulty stayed comparable on the
  appended items (e.g. `gemini-helium` summarization 0.428 on `sum01`–`sum60`
  vs 0.426 on `sum61`–`sum100`; triage 0.817 on `t001`–`t060` vs 0.859 on
  `t061`–`t150`).
- **Completeness:** 97 cells, **28,150 / 29,050** succeeded, 0 empty outputs,
  0 timeouts, 1 automatic retry (`translation/gemini-helium/cloud` `tr184`,
  transient HTTP 503). The only 900 failures are the 5 expected
  `qwen3.5-0.8b-tjs-wasm` load-error cells. Built-in generative backends ran
  with `WAE_BUILTIN_REPEATS=3`; in-page, native, Translator, Decisions and
  cloud backends ran 1× (in-page/native at `temperature: 0`, `maxTokens: 256`).
- **Recorded built-in model versions:** Chrome GPU `v3Nano 2025.06.30.1229`
  (component `2025.8.8.1141`, `nano_v3_gpu_component`); Chrome CPU
  `v3Nano 2025.08.14.1358` (component `2025.8.21.1028`,
  `nano_v3_cpu_component`); Chrome Gemma 4 `gemma4 2026.12.4.1031`
  (`gemma4_component`, both profiles); Chrome Translator `TranslateKit
  2025.11.24.0` (`de_en` pack `2024.10.8.1`); Chrome Decisions
  `EmbeddingGemma 300M` (`AIEmbeddings 2026.5.19.1005`); Edge Dev
  `Aion-1.1-Instruct 2026.12.19.1` (`EdgeLLMRuntime 2026.12.14.1`); Edge
  Translator `EdgeTranslateKit 2026.11.24.1` (`en-af` multilingual Germanic
  pack).

### Scores (mean and 95% CI)

Intervals are clustered by example id (Wilson for binary 0/1 means,
2,000-resample percentile bootstrap otherwise). Decode speeds are warm p50
across the multi-token suites (excluding 1-token sentiment where unset). Bold
marks the highest local score and every local backend statistically tied with
it (paired 95% bootstrap CI of Δ includes 0); `gemini-helium` is shown as a
cloud reference below.

| Backend | Sentiment (300) | Summaries ROUGE-L (100) | Extraction (150) | Translation chrF (200) | Triage (150) | Decode tok/s |
|---|---|---|---|---|---|---:|
| Gemini Nano (3×) | **0.937** [0.909–0.963] | 0.300 [0.285–0.314] | 0.971 [0.958–0.982] | **0.822** [0.801–0.842] | **0.732** [0.693–0.770] | 44.2–48.9 |
| Gemini Nano, greedy (3×) | **0.933** [0.899–0.956] | 0.304 [0.288–0.320] | 0.973 [0.960–0.985] | **0.823** [0.802–0.845] | **0.729** [0.687–0.769] | 45.0–51.2 |
| Gemma 4 built-in (3×) | 0.881 [0.846–0.917] | 0.322 [0.307–0.337] | **0.979** [0.971–0.988] | 0.799 [0.778–0.820] | **0.735** [0.699–0.767] | 96.5–99.1 |
| Gemma 4, greedy (3×) | 0.883 [0.842–0.915] | 0.324 [0.307–0.341] | **0.985** [0.975–0.993] | 0.806 [0.784–0.828] | **0.731** [0.691–0.769] | 95.6–96.0 |
| Gemma 4 + MTP, greedy (3×) | 0.883 [0.842–0.915] | 0.329 [0.312–0.346] | **0.982** [0.972–0.992] | **0.812** [0.791–0.833] | **0.729** [0.689–0.767] | 115.9–189.4 |
| Edge `Aion-1.1-Instruct` (3×) | 0.843 [0.798–0.880] | 0.356 [0.339–0.373] | 0.957 [0.942–0.970] | 0.727 [0.702–0.752] | 0.567 [0.513–0.616] | 100.5–112.9 |
| Summarizer, Chrome Nano (3×) | — | 0.357 [0.341–0.375] | — | — | — | 43.8 |
| Summarizer, Gemma 4 (3×) | — | 0.347 [0.332–0.363] | — | — | — | 96.2 |
| Summarizer, Gemma 4 + MTP (3×) | — | 0.354 [0.334–0.373] | — | — | — | 127.6 |
| Summarizer, Edge (3×) | — | **0.383** [0.363–0.404] | — | — | — | 110.1 |
| Translator, Chrome (1×) | — | — | — | 0.812 [0.790–0.833] | — | 3 ms total |
| Translator, Edge (1×) | — | — | — | **0.830** [0.809–0.850] | — | 11 ms total |
| Gemma 4 E2B, WebLLM (1×) | 0.873 [0.831–0.906] | 0.318 [0.299–0.337] | **0.987** [0.977–0.995] | **0.813** [0.790–0.836] | **0.758** [0.716–0.796] | 27.6–38.3 |
| Qwen3.5 2B, WebLLM (1×) | 0.807 [0.758–0.847] | 0.347 [0.329–0.366] | **0.983** [0.972–0.993] | 0.672 [0.646–0.698] | 0.642 [0.593–0.691] | 53.2–58.5 |
| LFM3 1.7B, TJS WebGPU (1×) | 0.663 [0.608–0.714] | **0.377** [0.360–0.393] | 0.972 [0.957–0.985] | 0.605 [0.570–0.640] | 0.616 [0.573–0.660] | 114.8–124.6 |
| Qwen3.5 0.8B, TJS WebGPU (1×) | 0.560 [0.503–0.615] | 0.323 [0.305–0.340] | 0.922 [0.900–0.942] | 0.579 [0.554–0.602] | 0.493 [0.449–0.536] | 90.9–111.8 |
| Qwen3 0.6B, TJS WebGPU (1×) | 0.353 [0.301–0.409] | 0.292 [0.274–0.310] | 0.923 [0.900–0.945] | 0.467 [0.441–0.492] | 0.558 [0.518–0.598] | 98.7–118.8 |
| Gemini Helium, cloud (1×) | 1.000 [0.987–1.000] | 0.427 [0.410–0.444] | 0.998 [0.995–1.000] | 0.894 [0.876–0.910] | 0.842 [0.813–0.869] | 1.97–2.34 s |

*(Edge's Translator streams ~13.8 chunks per sentence at 6 ms TTFT / 11 ms
median, recorded as 2,801.1 chunks/s — chunk-based, not LLM tokens/s. Chrome's
Translator returns a single chunk in 3 ms median. Native Node rows and Qwen3
0.6B Wasm are in the parity section below; `qwen3.5-0.8b-tjs-wasm` failed to
load on all five suites.)*

Key paired comparisons (95% paired bootstrap CIs):

- **Sentiment has one clear local leader:** `gemini-nano` (0.937) beats
  `decisions-language-model` on Chrome CPU (+0.040 [+0.013, +0.068]),
  `gemma4-builtin` (+0.056 [+0.026, +0.086]), `gemma4-e2b-webllm` (+0.063
  [+0.031, +0.096]) and `edge-builtin` (+0.093 [+0.060, +0.130]). Note that
  `gemma4 2026.12.4.1031` also resolved the old sentiment TTFT lag: 114 ms
  median (116 ms greedy), down from 866 ms on Chrome 156 and faster than
  Gemini Nano's 159 ms (Edge `edge-builtin`: 47 ms TTFT, 56 ms total).
- **Built-in Gemma 4 vs Gemma 4 E2B on WebLLM:** statistically tied on all five
  suites (sentiment +0.008 [−0.017, +0.033], summarization +0.005 [−0.008,
  +0.018], extraction −0.007 [−0.015, +0.001], translation −0.015 [−0.031,
  +0.002], triage −0.023 [−0.052, +0.006]), while built-in Gemma 4 decodes
  2.6–3.6× faster with no per-origin download.
- **Every Summarizer API beats its own Prompt API on ROUGE-L:** Chrome Nano
  +0.058 [+0.045, +0.071] (40.3 vs 47.6 words), Gemma 4 +0.025 [+0.012, +0.037]
  (47.7 vs 47.6 words), Edge +0.028 [+0.010, +0.044] (39.9 vs 58.8 words).
  `edge-summarizer` (0.383) ties `lfm3-1.7b-tjs-webgpu` (0.377, 57.9 words,
  Δ +0.006 [−0.013, +0.027]) and beats `chrome-summarizer` (+0.026 [+0.006,
  +0.045]) and `gemma4-summarizer` + MTP (+0.029 [+0.009, +0.048]). ROUGE-L
  measures lexical overlap on short synthetic texts, not human preference.
  (Edge's `Summarizer.measureInputUsage('')` returned 38 vs 118 for `'a'`,
  omitting a 79-token wrapper; subtracting `measureInputUsage('a') - 1` aligned
  `outputTokens` with streamed chunks: 51.6 vs 51.7.)
- **Extraction:** `gemma4-e2b-webllm` beats `gemini-nano` (+0.016 [+0.005,
  +0.029]) and `gemini-nano-greedy` (+0.013 [+0.002, +0.025]), and
  `gemma4-greedy` beats `gemini-nano` (+0.014 [+0.002, +0.027]), while
  `gemma4-builtin` vs `gemini-nano` (+0.009 [−0.002, +0.021]) and
  `gemma4-greedy` vs `gemini-nano-greedy` (+0.012 [−0.002, +0.023]) cross zero.
  `gemini-nano` beats `edge-builtin` (+0.014 [+0.002, +0.026]).
- **Translation:** `edge-translator` (0.830, 11 ms) ties `gemini-nano-greedy`
  (0.823, 404 ms), `gemini-nano` (0.822, 429 ms), `gemma4-e2b-webllm` (0.813)
  and `gemma4-greedy` + MTP (0.812), and edges out `chrome-translator` (0.812,
  3 ms; +0.018 [+0.002, +0.033]), `gemma4-greedy` (+0.024 [+0.005, +0.042]) and
  `gemma4-builtin` (+0.031 [+0.014, +0.048]). `chrome-translator` ties
  `gemini-nano` (Δ −0.009 [−0.027, +0.008]) at 3 ms vs 429 ms. `gemini-nano`
  beats `gemma4-builtin` (+0.023 [+0.007, +0.038]) and ties `gemma4-greedy`
  (+0.016 [−0.000, +0.033]).
- **Triage:** all six Gemma 4 and Gemini Nano generative cells tie (0.729–0.758)
  and beat `qwen3.5-2b-webllm` (0.642), `decisions-language-model` on Chrome
  CPU (0.629), `lfm3-1.7b-tjs-webgpu` (0.616) and `edge-builtin` (0.567).
  Default `gemini-nano` ties `gemini-nano-greedy` on every suite.

### Repeat stability (3×, fresh session per repeat)

| Backend | Sentiment (% same / SD) | Summaries (% same / SD) | Extraction (% same / SD) | Translation (% same / SD) | Triage (% same / SD) |
|---|---|---|---|---|---|
| `gemini-nano` | 99.0% / 0.0033 | 0.0% / 0.0011 | 94.7% / 0.0019 | 45.5% / 0.0016 | 88.0% / 0.0051 |
| `chrome-summarizer` | — | 0.0% / 0.0086 | — | — | — |
| `gemma4-builtin` | 97.7% / 0.0019 | 0.0% / 0.0050 | 60.7% / 0.0025 | 26.5% / 0.0034 | 56.7% / 0.0046 |
| `gemma4-summarizer` | — | 0.0% / 0.0106 | — | — | — |
| `gemma4-summarizer` + MTP | — | 100.0% / 0.0000 | — | — | — |
| `edge-builtin` | 100.0% / 0.0000 | 99.0% / 0.0002 | 100.0% / 0.0000 | 100.0% / 0.0000 | 100.0% / 0.0000 |
| `edge-summarizer` | — | 99.0% / 0.0003 | — | — | — |

All `most-predictable` (`*-greedy`) cells were 100.0% identical (SD 0.0000).
Even where Chrome's `balanced` mode rewrites every summary (0.0% identical),
dataset-level means stay tight (SD 0.0011–0.0106). On Edge Dev 161,
`Aion-1.1-Instruct` was deterministic across fresh sessions (and across
separate browser launches) on every example except `sum01`, where repeat 1
(right after `warmup: 1` ran `sum01`) differed from repeats 2 and 3 (which
matched each other).

### Multi-Token Prediction (`gemma4 2026.12.4.1031`)

Comparing `chrome-gemma4` → `chrome-gemma4-mtp` ([full diff](../reports/m4-pro/mtp.md)):

| Cell | Score (before → after) | Δ [95% CI] | Decode tok/s (ratio) | Latency p50 (ratio) | Outputs changed |
|---|---|---|---|---|---:|
| `extraction/gemma4-greedy` | 0.985 → 0.982 | −0.003 [−0.010, +0.003] | 96.0 → 189.4 (1.97×) | 523 → 338 ms (0.65×) | 4/150 |
| `triage/gemma4-greedy` | 0.731 → 0.729 | −0.002 [−0.016, +0.013] | 95.6 → 160.1 (1.67×) | 383 → 297 ms (0.77×) | 13/150 |
| `summarization/gemma4-greedy` | 0.324 → 0.329 | +0.006 [−0.002, +0.014] | 95.6 → 136.2 (1.42×) | 744 → 552 ms (0.74×) | 85/100 |
| `summarization/gemma4-summarizer` | 0.347 → 0.354 | +0.007 [−0.003, +0.017] | 96.2 → 127.6 (1.33×) | 939 → 803 ms (0.85×) | 100/100 |
| `translation/gemma4-greedy` | 0.806 → 0.812 | +0.006 [−0.003, +0.015] | 95.6 → 115.9 (1.21×) | 225 → 201 ms (0.90×) | 49/200 |
| `sentiment/gemma4-greedy` | 0.883 → 0.883 | +0.000 | — (1-token) | 116 → 123 ms (1.06×) | 0/300 |

Every score difference's 95% CI crosses zero. On `gemma4-greedy`, the changed
wording (85/100 summaries, 49/200 translations) comes from MTP itself because
`most-predictable` is deterministic without it. On `gemma4-summarizer`,
100/100 differ partly because the non-MTP Summarizer samples per session
(0.0% identical across repeats), whereas enabling MTP makes it 100.0%
deterministic across fresh sessions (and averages 21.7 streamed chunks for 57.3
tokens, ~2.6 tokens/chunk).

### Decisions API and calibration

| Backend (browser) | Sentiment (ECE / Brier) | Triage | Category | Urgent | Frustration (exact / MAE) | Triage conf / ECE / Brier | Latency p50 (sent / triage) |
|---|---|---|---|---|---|---|---|
| `embedding-gemma-v1` (Chrome GPU) | 0.763 (0.132 / 0.367) | 0.456 | 0.720 | 0.433 | 0.213 / 1.291 | 0.690 / 0.234 / 0.701 | 29 ms / 29 ms |
| `language-model` (Chrome CPU, `v3Nano`) | 0.897 (0.095 / 0.195) | 0.629 | 0.760 | 0.873 | 0.253 / 1.007 | 0.914 / 0.285 / 0.620 | 743 ms / 1.97 s |
| `language-model` (Edge GPU, `Aion-1.1-Instruct`) | 0.687 (0.201 / 0.448) | 0.520 | 0.653 | 0.700 | 0.207 / 1.324 | 0.753 / 0.233 / 0.698 | 67 ms / 256 ms |
| Prompt API, `gemini-nano` (Chrome GPU) | 0.937 | 0.732 | 0.864 | 0.884 | 0.447 / 0.647 | — | 177 ms / 1.00 s |
| Prompt API, `gemma4-builtin` (Chrome GPU) | 0.881 | 0.735 | 0.867 | 0.911 | 0.427 / 0.640 | — | 114 ms / 369 ms |
| Prompt API, `edge-builtin` (Edge GPU) | 0.843 | 0.567 | 0.673 | 0.693 | 0.333 / 1.180 | — | 56 ms / 492 ms |
| Cloud, `gemini-helium` | 1.000 | 0.842 | 0.973 | 0.953 | 0.600 / 0.467 | — | 2.01 s / 2.09 s |

Unlike Chrome 160 (where `language-model` still requires `force-cpu`), Edge Dev
161 runs `DecisionModel`'s `language-model` backend on the GPU (and does not
expose `embedding-gemma-v1`). On `urgent`, always answering `"false"` scores
0.747 (112/150); `embedding-gemma-v1` scores 0.433. All three Decisions API
backends are substantially overconfident on triage (ECE 0.233–0.285). On Edge,
`edge-builtin` (0.567) and `decisions-language-model` (0.520) are statistically
tied on triage (Δ +0.047 [−0.009, +0.100]); on Chrome, `gemini-nano` beats
`decisions-language-model` (CPU) on both sentiment (+0.040) and triage (+0.103
[+0.066, +0.138]).

### Browser vs native parity (Transformers.js 4.3.2 vs Node 26.13.1)

- **`Qwen3-0.6B-ONNX` (`q4`):** **100.0% identical** outputs across Wasm,
  WebGPU and Node on all five suites (900/900). WebGPU decodes at 98.7–118.8
  tokens/s, 12–14× Wasm (7.2–8.6) and ~2× Node on CPU (48.3–57.0).
- **`Qwen3.5-0.8B-Text-ONNX` (`q4`, 551 MB external `.onnx_data`):** **100.0%
  identical** between WebGPU (90.9–111.8 tokens/s) and Node (48.8–50.0) on all
  five suites, **but fails to load on Wasm** with `ERROR_CODE: 9: Could not
  find an implementation for GatherBlockQuantized(1) node with name
  '/model/embed_tokens/Gather_Quant'`.
- **`LFM3-1.7B-ONNX` (`q4f16`, 1.09 GB external `.onnx_data`):** loads from
  cache in ~1.0 s and decodes at 114.8–124.6 tokens/s on WebGPU (~1.8× Node's
  63.6–67.8), succeeding where the older monolithic 1.43 GB
  `Qwen3-1.7B-ONNX` `q4f16` hit `std::bad_alloc` (dropped from the active
  showcase along with `Qwen3-1.7B-q4f16_1-MLC`). Unlike the `q4` Qwen models,
  `q4f16` shows real WebGPU-vs-Node divergence:
  - `sentiment`: 0.663 vs 0.700, Δ **−0.037 [−0.070, −0.007]** (excludes 0),
    91.7% identical (25/300 differ).
  - `summarization`: 0.377 vs 0.373, Δ +0.004 [−0.004, +0.013], 33.0% identical.
  - `extraction`: 0.972 vs 0.973, Δ −0.002 [−0.005, +0.000], 99.3% identical.
  - `translation`: 0.605 vs 0.597, Δ +0.008 [−0.006, +0.024], 65.5% identical.
  - `triage`: 0.616 vs 0.602, Δ +0.013 [−0.007, +0.033], 66.7% identical.
  - *Stray `</think>` quirk:* even though Transformers.js 4.3.2 renders
    `<|im_start|>assistant\n<think></think>` with `enable_thinking: false`,
    `LFM3-1.7B` occasionally emitted a stray `</think>` and repeated or
    rambled past its answer: 7/100 summaries (9/100 in Node) and 24/200
    translations (21/200 in Node). That is model behavior, not a harness bug,
    and is left unscrubbed.

### Cloud reference (`gemini-helium`, `effort: 'low'`)

Priced at $1.50 / $7.50 per 1M input / output tokens (thinking tokens billed as
output; $0.075 cache read). `gemini-helium` significantly outperformed the best
local backend on every suite:

| Suite | Score | Δ vs best local [95% CI] | Latency p50 | Input tokens | Output tokens (thinking) | Cost |
|---|---:|---|---:|---:|---:|---:|
| `sentiment` (300) | 1.000 | +0.063 [+0.037, +0.091] | 2.01 s | 28,824 | 18,564 (17,964) | $0.1825 |
| `summarization` (100) | 0.427 | +0.044 [+0.022, +0.066] | 2.34 s | 18,323 | 34,669 (26,767) | $0.2875 |
| `extraction` (150) | 0.998 | +0.012 [+0.003, +0.020] | 1.97 s | 51,569 | 9,254 (1,044) | $0.1468 |
| `translation` (200) | 0.894 | +0.063 [+0.046, +0.081] | 2.15 s | 12,397 | 25,771 (22,867) | $0.2119 |
| `triage` (150) | 0.842 | +0.084 [+0.036, +0.131] | 2.09 s | 85,723 | 5,692 (138) | $0.1713 |
| **Total (900)** | | | | **196,836** | **93,950 (68,780)** | **$0.9999** |

### Gemma 3 1B re-test on WebLLM 0.2.89 (2026-12-20)

Separately from the showcase (not in `reports/m4-pro/run.json`),
`gemma3-1b-it-q4f16_1-MLC` was re-tested on the original 60 summaries
(`sum01`–`sum60`) in Chrome 160.0.8195.45 with WebLLM 0.2.89 and **no**
`chatOpts` override (WebLLM 0.2.89 sets `sliding_window_size: -1` in its
prebuilt config, following the upstream fix in
[WebLLM 0.2.87](https://github.com/mlc-ai/web-llm/pull/878)): **60/60 ok, 0
empty answers** (down from 46/60 empty on 0.2.85), ROUGE-L **0.292**
[0.275–0.310] (up from 0.051; in line with the earlier Transformers.js WebGPU
run at 0.304), 39.8 words, 72 ms TTFT p50, 764 ms latency p50, 70.9 tokens/s.

## Run log

Earlier runs, kept chronologically for history (see the
[errata](#errata-for-earlier-runs-2026-12-20) above for corrections to Edge's
model label, `gemma4-e2b-webllm`, and `linux-cpu` throughput). Milestones 1–4
and the Chrome 158 entries ran in a CPU-only Linux VM (4 cores, 16 GB); the
Apple M4 Pro entries ran on macOS (48 GB, Metal GPU).

- **Milestone 1:** sentiment on the Prompt API in Playwright-launched Chrome 154
  with a persistent profile.
  - First run: Gemini Nano downloaded in 119 s; 40/40 examples OK; TTFT p50
    1.44 s.
  - Second run: availability `available`, no download, model loaded in 1.5 s.
- **Milestone 2:** Gemini Nano, Chrome's Summarizer and Translator APIs, and
  Transformers.js (Qwen2.5-0.5B on Wasm), all on the same four suites.
  - WebLLM and Transformers.js WebGPU are implemented and report *unavailable*
    (no WebGPU adapter). WebLLM on a SwiftShader adapter loses the device.
  - Report: [`reports/2026-09-29-cpu`](https://github.com/swissspidy/web-ai-evals/tree/2234bfb/reports/2026-09-29-cpu) (removed from the site since;
    kept in the repository's history).
- **Milestone 3:** `web-ai-evals nightly` on Chrome Stable 154 and Beta 155,
  run on two consecutive "nights".
  - Both channels ship v3Nano 2025.08.14.1358, and neither night flagged
    anything.
  - Run-to-run noise on identical setups: up to 0.036 ROUGE-L (6 summaries)
    and 0.025 field accuracy (10 extractions).
  - A simulated model-version change flags every affected cell and exits 2.
  - Canary 156 couldn't install Nano here: Chrome requires 20 GB free, and
    `doctor` shows that reason. Example output:
    [`reports/nightly-example`](../reports/nightly-example/report.html).
- **Chrome 158 refresh (2026-11-30):** the full built-in suites on Chrome
  158.0.8127.88 Stable, the latest release that day (`doctor` and the run
  both confirmed it), CPU backend:
  [report](https://swissspidy.github.io/web-ai-evals/linux-cpu/)
  ([run file](../reports/linux-cpu/run.json)). Same Gemini Nano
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
  [report](https://swissspidy.github.io/web-ai-evals/linux-cpu/)
  ([run file](../reports/linux-cpu/run.json)).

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
  [report](https://swissspidy.github.io/web-ai-evals/m4-pro/)
  ([summary](../reports/m4-pro/summary.md),
  [MTP diff](../reports/m4-pro/mtp.md),
  [run file](../reports/m4-pro/run.json)).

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
    96 → 148) at the same quality (the outputs themselves change: 51 of 60
    greedy summaries, 58 of 200 translations, 3 of 300 sentiment answers):
    every score moved by 0.007 or less, except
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
    (unavailable on the Mac's GPU model; it runs with `force-cpu`, see below).
- **Decisions API on the M4 Pro's CPU backend (2026-12-01):** the
  `language-model` backend, which reports `unavailable` while the on-device
  model runs on the GPU, runs with the `force-cpu` preset (Chrome
  159.0.8154.34):
  [report](https://swissspidy.github.io/web-ai-evals/m4-pro/)
  ([run file](../reports/m4-pro/run.json)).

  | `language-model` backend | Sentiment | Triage | Category | Urgent | Frustration (exact / MAE) | Median latency (triage / sentiment) |
  |---|---|---|---|---|---|---|
  | Apple M4 Pro, CPU backend | 0.897 | 0.617 | 0.717 | 0.900 | 0.233 / 1.00 | 2.0 s / 0.74 s |
  | Linux VM (4 cores), CPU backend | 0.903 | 0.628 | 0.767 | 0.900 | 0.217 / 0.96 | 4.4 s / 1.7 s |

  - Same quality on both machines, about twice as fast on the M4 Pro.
  - Still overconfident: mean confidence 0.91, expected calibration error
    0.30 (Linux: 0.90 and 0.27).
- **One report per machine (2026-12-01):** the M4 Pro runs (the showcase and
  the Decisions API on the CPU backend, now the `chrome-cpu` browser) became
  [`m4-pro`](https://swissspidy.github.io/web-ai-evals/m4-pro/), and the two
  Linux runs became
  [`linux-cpu`](https://swissspidy.github.io/web-ai-evals/linux-cpu/), with
  `wae merge`. The first report (Chrome 154/156) left the site. Still to
  measure on the M4 Pro: Phi-4-mini on Edge, and Qwen3 1.7B on Transformers.js
  WebGPU and natively with the q4f16 weights (its q4 cells no longer match the
  config, so the next `--retry` runs them).
- **M4 Pro report amended (2026-12-01):** the first run of
  `scripts/run-mac-benchmarks.sh` that amends a report (`--retry`) filled in
  what the [M4 Pro report](https://swissspidy.github.io/web-ai-evals/m4-pro/)
  was missing.
  - **Phi-4-mini** *(erratum: actually `Aion-1.1-Instruct` `2026.10.2.1`; see
    [errata](#errata-for-earlier-runs-2026-12-20))* (Edge Dev 160.0.4416.0) ran
    on every suite. It scores
    highest on summarization ROUGE-L on this machine (0.376, against 0.320 for
    Gemini Nano and 0.323 for Gemma 4 — lexical overlap on 60 short synthetic
    blurbs, not a human or LLM-judge preference rating) and decodes faster than
    both (~110 tokens/s, against ~50 and ~95; Gemma 4 with Multi-Token
    Prediction reaches 128 on summaries and 180 on extraction), but trails on
    sentiment (0.850 vs 0.933) and translation (chrF 0.730 vs 0.820);
    extraction 0.955, triage 0.611.
  - **Qwen3 1.7B** with the q4f16 weights: natively in Node, sentiment 0.757,
    summaries 0.339, extraction 0.957, translation 0.630, triage 0.611. In the
    page, Transformers.js WebGPU failed to create the ONNX Runtime session in
    this run (`std::bad_alloc`), so there are no browser numbers for it yet.
  - **Note on triage prompt drift:** in that run, Phi-4-mini and Qwen3 1.7B
    native ran with the updated `decide` prompt from 2026-12-01, while the
    2026-11-30 triage cells (including Qwen3 1.7B WebLLM at 0.239 and Qwen3
    0.6B at 0.000) used the earlier prompt because `cell.task` had not recorded
    the resolved default prompt yet. See the 2026-12-14–15 refresh below.
- **M4 Pro triage refresh (2026-12-14–15):** re-ran `triage` with
  `scripts/run-mac-benchmarks.sh --suites triage` after prompt stamping landed
  so all 14 `triage` cells record the same suite `decide` template
  (`sha256:1ab4e7bfde9b`). Every generative backend now runs that prompt (the
  two Decisions API backends receive the structured questions and ticket text
  directly rather than the JSON-only template). Chrome had updated from
  159.0.8154.34 to 160.0.8195.20 (160 rolling out; Edge Dev stayed
  160.0.4416.0, Node 26.13.1), and the other four suites remain on Chrome 159:

  | Backend | Before | After | Notes |
  |---|---:|---:|---|
  | Gemini Nano (GPU) | 0.683 | **0.722** | Profile recorded `v3Nano` `2025.08.14.1358` (component `2025.8.21.1028`); ledger/`doctor` lists `nano_v3_gpu_component` `2025.8.8.1141` |
  | Gemma 4, built in | 0.683 | 0.689 | `2026.11.3.1140`, 95.6 tokens/s |
  | Gemma 4, greedy | 0.689 | 0.689 | `2026.11.3.1140`, 95.0 tokens/s |
  | Gemma 4 + MTP, greedy | 0.689 | 0.683 | 159.1 tokens/s (1.68×), 6/60 outputs changed vs without MTP |
  | Gemma 4 E2B, WebLLM | 0.728 | 0.689 | `q4f16_1`, 27.3 tokens/s |
  | Decisions API, `language-model` (`chrome-cpu`) | 0.617 | 0.617 | 0/60 changed; now records `v3Nano` `2025.08.14.1358` |
  | Phi-4-mini (Edge Dev) | 0.611 | 0.611 | 0/60 changed (already on the updated prompt) |
  | Qwen3 1.7B, native (Node, ONNX `q4f16`) | 0.611 | 0.611 | 0/60 changed (already on the updated prompt) |
  | Qwen3 0.6B, Transformers.js WebGPU (ONNX `q4`) | — | 0.572 | New; 60/60 identical to native, 94.6 tokens/s (489 ms median) |
  | Qwen3 0.6B, native (Node, ONNX `q4`) | 0.000 | 0.572 | 48.1 tokens/s (1.01 s median) |
  | Qwen3 0.6B, Transformers.js Wasm (ONNX `q4`) | 0.000 | 0.572 | 60/60 identical to native, 7.9 tokens/s (6.15 s median) |
  | Decisions API, EmbeddingGemma | 0.483 | 0.483 | 0/60 changed, 29 ms median |
  | Qwen3 1.7B, WebLLM (MLC `q4f16_1`) | 0.239 | 0.456 | Category 0.250 → 0.783; still marks `urgent: "true"` on 56/60 tickets (0.317) |

  - **Qwen3 1.7B WebLLM vs native:** on the same prompt, WebLLM nearly doubled
    (0.239 → 0.456) and beat the native ONNX build on category (0.783 vs 0.633),
    but stayed below it overall (0.456 vs 0.611) because it answered `urgent:
    "true"` on 56/60 tickets (vs 16/60, accuracy 0.783) and scored lower on
    frustration (0.267 vs 0.417). The two use different quantizations and
    runtimes (MLC `q4f16_1` with a JSON-schema grammar constraint vs ONNX
    `q4f16` in Transformers.js without one), so this is not a same-weights
    parity comparison.
  - **Qwen3 0.6B three-way parity (2026-12-15 retry):** in the 2026-12-14 pass,
    `qwen3-1.7b-tjs-webgpu` failed with `std::bad_alloc` as before, and
    `qwen3-0.6b-tjs-wasm` and the new `qwen3-0.6b-tjs-webgpu` cell immediately
    after it in the same tab also failed with `std::bad_alloc` (while
    `qwen3-0.6b-native` failed to load with `TypeError: terminated`). Retrying
    just those three `qwen3-0.6b` backends on 2026-12-15 (without
    `qwen3-1.7b-tjs-webgpu` loading first in the same tab) succeeded 60/60 on
    all three with identical outputs on every ticket (0.572: category 0.650,
    urgent 0.767, frustration 0.300, MAE 1.317), clearing the carried-forward
    warnings and the triage prompt-drift note from the report. WebGPU decoded
    ~12× faster than Wasm (94.6 vs 7.9 tokens/s) and ~2× faster than Node on
    CPU (48.1 tokens/s). `BrowserSession` also now opens a fresh page before
    the next load after an in-page runtime or failed load so an exhausted Wasm
    heap cannot spill into later backends during a full run.
    `qwen3-1.7b-tjs-webgpu` remains the only `load error` cell in `triage`.
- **Milestone 4:** promptfoo 0.123 → provider → Chrome → Gemini Nano,
  [`nano-smoke.yaml`](../examples/promptfoo/nano-smoke.yaml)
  passes 3/3. The Harbor assessment is in [docs/harbor.md](harbor.md).

## First report (Chrome 154 and 156, 2026-09-29)

It is no longer on the site; its files are in the repository's history:
[`reports/2026-09-29-cpu/`](https://github.com/swissspidy/web-ai-evals/tree/2234bfb/reports/2026-09-29-cpu). It compares Gemini Nano,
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
  Chrome 158, see the [Chrome 158 refresh](#run-log)).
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
  *(Fixed upstream in WebLLM 0.2.87 and verified on 0.2.89 above: 60/60 ok,
  ROUGE-L 0.292 [0.275–0.310].)*

Phi-4-mini was attempted on the M4 Pro on 2026-11-30 (see the run log): Edge Dev
160 reported the Prompt API as available but couldn't create a session.

**Headless:** the Prompt API and Summarizer work in Chrome's new headless mode
once the model is in the profile, with timings matching headful.
