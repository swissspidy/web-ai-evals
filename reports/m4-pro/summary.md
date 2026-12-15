# Built-in AI vs in-page models

> Corrected after the run from data in this file: 5 Edge cells now show Edge's version from fullVersionList (they recorded Chromium's), and 17 cells in the Gemma 4 browsers name gemma4_component, the Gemma 4 asset the profile's ledger recorded (the version check had fallen back to Gemini Nano's files).

> chrome-cpu is the same Chrome with the force-cpu preset (its on-device model on the CPU backend), run on 2026-12-01: the Decisions API language-model backend only runs there in Chrome 158–159. Its cells come from a separate run on the same machine, merged into this one.

> qwen3-1.7b-tjs-webgpu has no results: with the q4 weights the model file (2.15 GB) is over the 2 GB a browser can load in one buffer, and with q4f16 (one 1.43 GB file) ONNX Runtime Web runs out of its 32-bit Wasm memory (4 GB) creating the session (std::bad_alloc). The same weights run natively (qwen3-1.7b-native), and Qwen3 1.7B runs in the page on WebLLM (qwen3-1.7b-webllm).

> Corrected after the run: chrome-translator no longer shows Gemini Nano’s v3Nano label (Chrome’s Translator API uses TranslateKit) or the 427.4 tokens/s figure derived from 6 two-chunk outputs out of 200.

> Triage prompt note: all triage cells except qwen3-0.6b-tjs-wasm and qwen3-0.6b-native now share the updated decide prompt (refreshed 2026-12-14). Those two cells kept their 2026-11-30 results (0.000, earlier prompt) after their retries failed to load. Re-run `scripts/run-mac-benchmarks.sh --suites triage --backends qwen3-0.6b-tjs-wasm,qwen3-0.6b-tjs-webgpu,qwen3-0.6b-native` on the M4 Pro to finish refreshing them.

> chrome was updated from 159.0.8154.34 to 160.0.8195.20 between runs: its cells ran on either version (see each cell's environment)

> kept previous result for triage/qwen3-0.6b-tjs-wasm/chrome (retry produced no ok examples: Error: Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc)

> chrome-cpu was updated from 159.0.8154.34 to 160.0.8195.20 between runs: its cells ran on either version (see each cell's environment)

> chrome-gemma4 was updated from 159.0.8154.34 to 160.0.8195.20 between runs: its cells ran on either version (see each cell's environment)

> chrome-gemma4-mtp was updated from 159.0.8154.34 to 160.0.8195.20 between runs: its cells ran on either version (see each cell's environment)

> kept previous result for triage/qwen3-0.6b-native/node (retry produced no ok examples: Error: TypeError: terminated)

## sentiment

| Backend | Model | Browser | Status | accuracy | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 159.0.8154.34 | ok | 0.933 | 155 ms | 173 ms | 52.2 |
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 159.0.8154.34 | ok | 0.763 | 29 ms | 29 ms | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.600 | 129 ms | 156 ms | — |
| qwen3-1.7b-webllm | Qwen3-1.7B-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.780 | 71 ms | 82 ms | — |
| qwen3-1.7b-tjs-webgpu | onnx-community/Qwen3-1.7B-ONNX · q4f16 · webgpu | chrome 159.0.8154.34 | load error | 0.000 | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 159.0.8154.34 | ok | 0.353 | 710 ms | 710 ms | 8.4 |
| decisions-language-model | DecisionModel (language-model) | chrome-cpu 159.0.8154.34 | ok | 0.897 | 744 ms | 744 ms | — |
| gemma4-builtin | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.883 | 897 ms | 898 ms | — |
| gemma4-greedy | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.883 | 891 ms | 891 ms | — |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 159.0.8154.34 | ok | 0.880 | 927 ms | 929 ms | 55.8 |
| phi-4-mini | Edge built-in model | edge 160.0.4416.0 | ok | 0.850 | 47 ms | 56 ms | — |
| qwen3-1.7b-native | onnx-community/Qwen3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.757 | 566 ms | 567 ms | 21.3 |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.353 | 173 ms | 174 ms | 47.2 |

**Browser vs reference** (accuracy)

| Run | Reference | Δ | Same output | Failed only here |
|---|---|---:|---:|---:|
| sentiment/qwen3-1.7b-tjs-webgpu/chrome | sentiment/qwen3-1.7b-native/node | -0.757 ⚠️ | — | 300 |
| sentiment/qwen3-0.6b-tjs-wasm/chrome | sentiment/qwen3-0.6b-native/node | +0.000 | 100.0% | 0 |

## summarization

| Backend | Model | Browser | Status | rougeL | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 159.0.8154.34 | ok | 0.320 | 325 ms | 1.45 s | 50.4 |
| chrome-summarizer | v3Nano | chrome 159.0.8154.34 | ok | 0.349 | 718 ms | 1.80 s | 44.6 |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.272 | 288 ms | 3.28 s | 30.5 |
| qwen3-1.7b-webllm | Qwen3-1.7B-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.339 | 135 ms | 601 ms | 81.4 |
| qwen3-1.7b-tjs-webgpu | onnx-community/Qwen3-1.7B-ONNX · q4f16 · webgpu | chrome 159.0.8154.34 | load error | 0.000 | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 159.0.8154.34 | ok | 0.305 | 1.59 s | 6.87 s | 8.2 |
| gemma4-builtin | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.323 | 154 ms | 761 ms | 92.4 |
| gemma4-greedy | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.324 | 163 ms | 795 ms | 89.8 |
| gemma4-summarizer | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.331 | 380 ms | 944 ms | 89.7 |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 159.0.8154.34 | ok | 0.331 | 159 ms | 597 ms | 128.2 |
| gemma4-summarizer | gemma4 | chrome-gemma4-mtp 159.0.8154.34 | ok | 0.354 | 372 ms | 831 ms | 112.1 |
| phi-4-mini | Edge built-in model | edge 160.0.4416.0 | ok | 0.376 | 126 ms | 741 ms | 112.5 |
| qwen3-1.7b-native | onnx-community/Qwen3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.339 | 1.24 s | 2.58 s | 25.5 |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.305 | 306 ms | 1.11 s | 52.3 |

**Browser vs reference** (rougeL)

| Run | Reference | Δ | Same output | Failed only here |
|---|---|---:|---:|---:|
| summarization/qwen3-1.7b-tjs-webgpu/chrome | summarization/qwen3-1.7b-native/node | -0.339 ⚠️ | — | 60 |
| summarization/qwen3-0.6b-tjs-wasm/chrome | summarization/qwen3-0.6b-native/node | +0.000 | 100.0% | 0 |

## extraction

| Backend | Model | Browser | Status | fields | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 159.0.8154.34 | ok | 0.970 | 381 ms | 1.18 s | 44.4 |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.985 | 170 ms | 1.55 s | 33.8 |
| qwen3-1.7b-webllm | Qwen3-1.7B-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.953 | 92 ms | 556 ms | 83.9 |
| qwen3-1.7b-tjs-webgpu | onnx-community/Qwen3-1.7B-ONNX · q4f16 · webgpu | chrome 159.0.8154.34 | load error | 0.000 | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 159.0.8154.34 | ok | 0.923 | 948 ms | 6.46 s | 8.3 |
| gemma4-builtin | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.982 | 154 ms | 533 ms | 95.0 |
| gemma4-greedy | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.985 | 154 ms | 529 ms | 95.0 |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 159.0.8154.34 | ok | 0.982 | 163 ms | 349 ms | 179.9 |
| phi-4-mini | Edge built-in model | edge 160.0.4416.0 | ok | 0.955 | 111 ms | 366 ms | 106.9 |
| qwen3-1.7b-native | onnx-community/Qwen3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.957 | 801 ms | 2.17 s | 26.2 |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.923 | 194 ms | 1.07 s | 52.1 |

**Browser vs reference** (fields)

| Run | Reference | Δ | Same output | Failed only here |
|---|---|---:|---:|---:|
| extraction/qwen3-1.7b-tjs-webgpu/chrome | extraction/qwen3-1.7b-native/node | -0.957 ⚠️ | — | 150 |
| extraction/qwen3-0.6b-tjs-wasm/chrome | extraction/qwen3-0.6b-native/node | +0.000 | 100.0% | 0 |

## translation

| Backend | Model | Browser | Status | chrF | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 159.0.8154.34 | ok | 0.820 | 187 ms | 430 ms | 47.9 |
| chrome-translator | TranslateKit | chrome 159.0.8154.34 | ok | 0.812 | 4 ms | 4 ms | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.716 | 92 ms | 414 ms | 37.6 |
| qwen3-1.7b-webllm | Qwen3-1.7B-q4f16_1-MLC · q4f16_1 | chrome 159.0.8154.34 | ok | 0.606 | 53 ms | 226 ms | 87.1 |
| qwen3-1.7b-tjs-webgpu | onnx-community/Qwen3-1.7B-ONNX · q4f16 · webgpu | chrome 159.0.8154.34 | load error | 0.000 | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 159.0.8154.34 | ok | 0.467 | 472 ms | 1.99 s | 8.5 |
| gemma4-builtin | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.791 | 109 ms | 232 ms | 95.0 |
| gemma4-greedy | gemma4 | chrome-gemma4 159.0.8154.34 | ok | 0.804 | 109 ms | 227 ms | 95.2 |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 159.0.8154.34 | ok | 0.803 | 117 ms | 208 ms | 105.8 |
| phi-4-mini | Edge built-in model | edge 160.0.4416.0 | ok | 0.730 | 45 ms | 150 ms | 112.4 |
| qwen3-1.7b-native | onnx-community/Qwen3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.630 | 355 ms | 841 ms | 26.8 |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.467 | 107 ms | 356 ms | 52.6 |

**Browser vs reference** (chrF)

| Run | Reference | Δ | Same output | Failed only here |
|---|---|---:|---:|---:|
| translation/qwen3-1.7b-tjs-webgpu/chrome | translation/qwen3-1.7b-native/node | -0.630 ⚠️ | — | 200 |
| translation/qwen3-0.6b-tjs-wasm/chrome | translation/qwen3-0.6b-native/node | +0.000 | 100.0% | 0 |

## triage

| Backend | Model | Browser | Status | decisions | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 160.0.8195.20 | ok | 0.722 | 593 ms | 994 ms | 44.8 |
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 160.0.8195.20 | ok | 0.483 | 29 ms | 29 ms | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.20 | ok | 0.689 | 567 ms | 1.28 s | 27.3 |
| qwen3-1.7b-webllm | Qwen3-1.7B-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.20 | ok | 0.456 | 219 ms | 476 ms | 77.3 |
| qwen3-1.7b-tjs-webgpu | onnx-community/Qwen3-1.7B-ONNX · q4f16 · webgpu | chrome 160.0.8195.20 | load error | 0.000 | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 159.0.8154.34 | ok | 0.000 | 2.45 s | 7.14 s | 8.0 |
| decisions-language-model | DecisionModel (language-model) | chrome-cpu 160.0.8195.20 | ok | 0.617 | 1.98 s | 1.98 s | — |
| gemma4-builtin | gemma4 | chrome-gemma4 160.0.8195.20 | ok | 0.689 | 196 ms | 385 ms | 95.6 |
| gemma4-greedy | gemma4 | chrome-gemma4 160.0.8195.20 | ok | 0.689 | 194 ms | 386 ms | 95.0 |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 160.0.8195.20 | ok | 0.683 | 208 ms | 298 ms | 159.1 |
| phi-4-mini | Edge built-in model | edge 160.0.4416.0 | ok | 0.611 | 286 ms | 486 ms | 98.6 |
| qwen3-1.7b-native | onnx-community/Qwen3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.611 | 2.22 s | 2.90 s | 24.6 |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.000 | 413 ms | 1.19 s | 48.5 |
| qwen3-0.6b-tjs-webgpu | onnx-community/Qwen3-0.6B-ONNX · q4 · webgpu | chrome 160.0.8195.20 | load error | 0.000 | — | — | — |

**Browser vs reference** (decisions)

| Run | Reference | Δ | Same output | Failed only here |
|---|---|---:|---:|---:|
| triage/qwen3-1.7b-tjs-webgpu/chrome | triage/qwen3-1.7b-native/node | -0.611 ⚠️ | — | 60 |
| triage/qwen3-0.6b-tjs-wasm/chrome | triage/qwen3-0.6b-native/node | +0.000 | 100.0% | 0 |
| triage/qwen3-0.6b-tjs-webgpu/chrome | triage/qwen3-0.6b-native/node | +0.000 ⚠️ | — | 60 |
