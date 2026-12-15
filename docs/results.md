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
  showcase.
- **[CPU-only Linux VM](https://swissspidy.github.io/web-ai-evals/linux-cpu/)**
  ([`reports/linux-cpu`](../reports/linux-cpu)): the built-in APIs on Chrome's
  CPU backend.

When a model or browser fails, or the config changes, the report is amended
rather than replaced: `wae run --resume run.json --retry` runs the missing
cells, the failed ones and the ones that no longer match the config (a changed
dataset, example count, task or backend setting) into the same run file, and keeps
the rest. `wae merge` folds a run made separately on the same machine into it.
On a Mac, `scripts/run-mac-benchmarks.sh` does all of it: run it again and it
amends `reports/<chip>/`. The entries below say when each part of a report was
measured; a run file's notes say what was merged or corrected.

## Run log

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
  - **Phi-4-mini** (Edge Dev 160.0.4416.0) ran on every suite. It scores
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

Phi-4-mini was attempted on the M4 Pro on 2026-11-30 (see the run log): Edge Dev
160 reported the Prompt API as available but couldn't create a session.

**Headless:** the Prompt API and Summarizer work in Chrome's new headless mode
once the model is in the profile, with timings matching headful.
