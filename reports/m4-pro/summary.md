# Built-in AI vs in-page models

## sentiment

| Backend | Model | Browser | Status | accuracy | 95% CI | Repeats | TTFT p50 | Latency p50 | Tokens/s p50 | Cost |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 160.0.8195.45 | ok | 0.933 | 0.899–0.956 | 3× (100.0% same) | 156 ms | 175 ms | — | — |
| gemini-nano-greedy | v3Nano | chrome 160.0.8195.45 | ok | 0.933 | 0.899–0.956 | 3× (100.0% same) | 156 ms | 175 ms | — | — |
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 160.0.8195.45 | ok | 0.763 | 0.712–0.808 | 1× | 29 ms | 29 ms | — | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.873 | 0.831–0.906 | 1× | 126 ms | 154 ms | — | — |
| qwen3.5-2b-webllm | Qwen3.5-2B-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.807 | 0.758–0.847 | 1× | 112 ms | 130 ms | — | — |
| lfm3-1.7b-tjs-webgpu | onnx-community/LFM3-1.7B-ONNX · q4f16 · webgpu | chrome 160.0.8195.45 | ok | 0.663 | 0.608–0.714 | 1× | 88 ms | 89 ms | 120.7 | — |
| qwen3.5-0.8b-tjs-webgpu | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.560 | 0.503–0.615 | 1× | 77 ms | 86 ms | 110.1 | — |
| qwen3.5-0.8b-tjs-wasm | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · wasm | chrome 160.0.8195.45 | load error | 0.000 | — | 1× | — | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 160.0.8195.45 | ok | 0.353 | 0.301–0.409 | 1× | 718 ms | 718 ms | 8.4 | — |
| qwen3-0.6b-tjs-webgpu | onnx-community/Qwen3-0.6B-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.353 | 0.301–0.409 | 1× | 72 ms | 73 ms | 111.1 | — |
| decisions-language-model | DecisionModel (language-model) | chrome-cpu 160.0.8195.45 | ok | 0.897 | 0.857–0.926 | 1× | 743 ms | 743 ms | — | — |
| gemma4-builtin | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.883 | 0.842–0.915 | 3× (100.0% same) | 116 ms | 116 ms | — | — |
| gemma4-greedy | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.883 | 0.842–0.915 | 3× (100.0% same) | 116 ms | 116 ms | — | — |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 160.0.8195.45 | ok | 0.883 | 0.842–0.915 | 3× (100.0% same) | 123 ms | 123 ms | — | — |
| edge-builtin | Aion-1.1-Instruct | edge 161.0.4465.0 | ok | 0.843 | 0.798–0.880 | 3× (100.0% same) | 48 ms | 57 ms | — | — |
| decisions-language-model | DecisionModel (language-model) | edge 161.0.4465.0 | ok | 0.687 | 0.632–0.737 | 1× | 67 ms | 67 ms | — | — |
| lfm3-1.7b-native | onnx-community/LFM3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.700 | 0.646–0.749 | 1× | 278 ms | 279 ms | 67.3 | — |
| qwen3.5-0.8b-native | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · cpu | node 26.13.1 | ok | 0.560 | 0.503–0.615 | 1× | 185 ms | 206 ms | 49.8 | — |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.353 | 0.301–0.409 | 1× | 169 ms | 169 ms | 49.3 | — |
| gemini-helium | gemini-helium | cloud gemini | ok | 1.000 | 0.987–1.000 | 1× | 2.00 s | 2.01 s | — | $0.18 |

**Browser vs reference** (accuracy)

| Run | Reference | Δ | 95% CI (Δ) | Same output | Failed only here |
|---|---|---:|---:|---:|---:|
| sentiment/lfm3-1.7b-tjs-webgpu/chrome | sentiment/lfm3-1.7b-native/node | -0.037 | [-0.070, -0.007] | 91.7% | 0 |
| sentiment/qwen3.5-0.8b-tjs-webgpu/chrome | sentiment/qwen3.5-0.8b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| sentiment/qwen3.5-0.8b-tjs-wasm/chrome | sentiment/qwen3.5-0.8b-native/node | -0.560 ⚠️ | [-0.613, -0.503] | — | 300 |
| sentiment/qwen3-0.6b-tjs-wasm/chrome | sentiment/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| sentiment/qwen3-0.6b-tjs-webgpu/chrome | sentiment/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |

## summarization

| Backend | Model | Browser | Status | rougeL | 95% CI | Repeats | TTFT p50 | Latency p50 | Tokens/s p50 | Cost |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 160.0.8195.45 | ok | 0.300 | 0.284–0.316 | 3× (100.0% same) | 329 ms | 1.50 s | 49.7 | — |
| gemini-nano-greedy | v3Nano | chrome 160.0.8195.45 | ok | 0.304 | 0.288–0.320 | 3× (100.0% same) | 329 ms | 1.49 s | 49.9 | — |
| chrome-summarizer | v3Nano | chrome 160.0.8195.45 | ok | 0.352 | 0.335–0.370 | 3× (100.0% same) | 747 ms | 1.87 s | 43.5 | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.318 | 0.299–0.337 | 1× | 282 ms | 1.96 s | 31.4 | — |
| qwen3.5-2b-webllm | Qwen3.5-2B-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.347 | 0.329–0.366 | 1× | 227 ms | 1.26 s | 55.4 | — |
| lfm3-1.7b-tjs-webgpu | onnx-community/LFM3-1.7B-ONNX · q4f16 · webgpu | chrome 160.0.8195.45 | ok | 0.377 | 0.360–0.393 | 1× | 144 ms | 752 ms | 119.6 | — |
| qwen3.5-0.8b-tjs-webgpu | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.323 | 0.305–0.340 | 1× | 128 ms | 738 ms | 90.9 | — |
| qwen3.5-0.8b-tjs-wasm | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · wasm | chrome 160.0.8195.45 | load error | 0.000 | — | 1× | — | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 160.0.8195.45 | ok | 0.292 | 0.274–0.310 | 1× | 1.77 s | 7.80 s | 7.2 | — |
| qwen3-0.6b-tjs-webgpu | onnx-community/Qwen3-0.6B-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.292 | 0.274–0.310 | 1× | 147 ms | 573 ms | 101.1 | — |
| gemma4-builtin | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.322 | 0.306–0.338 | 3× (100.0% same) | 151 ms | 756 ms | 95.5 | — |
| gemma4-greedy | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.324 | 0.307–0.341 | 3× (100.0% same) | 151 ms | 744 ms | 95.6 | — |
| gemma4-summarizer | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.348 | 0.329–0.366 | 3× (100.0% same) | 359 ms | 912 ms | 95.5 | — |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 160.0.8195.45 | ok | 0.329 | 0.312–0.346 | 3× (100.0% same) | 158 ms | 552 ms | 136.2 | — |
| gemma4-summarizer | gemma4 | chrome-gemma4-mtp 160.0.8195.45 | ok | 0.354 | 0.334–0.373 | 3× (100.0% same) | 370 ms | 806 ms | 126.2 | — |
| edge-builtin | Aion-1.1-Instruct | edge 161.0.4465.0 | ok | 0.356 | 0.339–0.373 | 3× (99.0% same) | 129 ms | 785 ms | 109.6 | — |
| edge-summarizer | Aion-1.1-Instruct | edge 161.0.4465.0 | ok | 0.383 | 0.363–0.404 | 3× (99.0% same) | 132 ms | 600 ms | 109.6 | — |
| lfm3-1.7b-native | onnx-community/LFM3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.373 | 0.357–0.388 | 1× | 585 ms | 1.71 s | 66.0 | — |
| qwen3.5-0.8b-native | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · cpu | node 26.13.1 | ok | 0.323 | 0.305–0.340 | 1× | 321 ms | 1.46 s | 49.3 | — |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.292 | 0.274–0.310 | 1× | 310 ms | 1.12 s | 53.3 | — |
| gemini-helium | gemini-helium | cloud gemini | ok | 0.427 | 0.410–0.444 | 1× | 2.10 s | 2.34 s | — | $0.29 |

**Browser vs reference** (rougeL)

| Run | Reference | Δ | 95% CI (Δ) | Same output | Failed only here |
|---|---|---:|---:|---:|---:|
| summarization/lfm3-1.7b-tjs-webgpu/chrome | summarization/lfm3-1.7b-native/node | +0.004 | [-0.004, +0.013] | 33.0% | 0 |
| summarization/qwen3.5-0.8b-tjs-webgpu/chrome | summarization/qwen3.5-0.8b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| summarization/qwen3.5-0.8b-tjs-wasm/chrome | summarization/qwen3.5-0.8b-native/node | -0.323 ⚠️ | [-0.340, -0.305] | — | 100 |
| summarization/qwen3-0.6b-tjs-wasm/chrome | summarization/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| summarization/qwen3-0.6b-tjs-webgpu/chrome | summarization/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |

## extraction

| Backend | Model | Browser | Status | fields | 95% CI | Repeats | TTFT p50 | Latency p50 | Tokens/s p50 | Cost |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 160.0.8195.45 | ok | 0.972 | 0.958–0.983 | 3× (100.0% same) | 395 ms | 1.21 s | 45.1 | — |
| gemini-nano-greedy | v3Nano | chrome 160.0.8195.45 | ok | 0.973 | 0.960–0.985 | 3× (100.0% same) | 379 ms | 1.16 s | 45.5 | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.987 | 0.977–0.995 | 1× | 140 ms | 1.20 s | 34.7 | — |
| qwen3.5-2b-webllm | Qwen3.5-2B-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.983 | 0.972–0.993 | 1× | 147 ms | 1.01 s | 56.8 | — |
| lfm3-1.7b-tjs-webgpu | onnx-community/LFM3-1.7B-ONNX · q4f16 · webgpu | chrome 160.0.8195.45 | ok | 0.972 | 0.957–0.985 | 1× | 79 ms | 419 ms | 124.6 | — |
| qwen3.5-0.8b-tjs-webgpu | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.922 | 0.900–0.942 | 1× | 87 ms | 572 ms | 111.2 | — |
| qwen3.5-0.8b-tjs-wasm | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · wasm | chrome 160.0.8195.45 | load error | 0.000 | — | 1× | — | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 160.0.8195.45 | ok | 0.923 | 0.900–0.945 | 1× | 933 ms | 6.29 s | 8.5 | — |
| qwen3-0.6b-tjs-webgpu | onnx-community/Qwen3-0.6B-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.923 | 0.900–0.945 | 1× | 91 ms | 491 ms | 114.1 | — |
| gemma4-builtin | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.982 | 0.970–0.992 | 3× (100.0% same) | 151 ms | 523 ms | 96.0 | — |
| gemma4-greedy | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.985 | 0.975–0.993 | 3× (100.0% same) | 151 ms | 523 ms | 96.0 | — |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 160.0.8195.45 | ok | 0.982 | 0.972–0.992 | 3× (100.0% same) | 161 ms | 338 ms | 189.4 | — |
| edge-builtin | Aion-1.1-Instruct | edge 161.0.4465.0 | ok | 0.957 | 0.942–0.970 | 3× (100.0% same) | 113 ms | 372 ms | 104.8 | — |
| lfm3-1.7b-native | onnx-community/LFM3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.973 | 0.958–0.985 | 1× | 323 ms | 941 ms | 67.8 | — |
| qwen3.5-0.8b-native | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · cpu | node 26.13.1 | ok | 0.922 | 0.900–0.942 | 1× | 214 ms | 1.29 s | 50.0 | — |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.923 | 0.900–0.945 | 1× | 191 ms | 1.02 s | 55.0 | — |
| gemini-helium | gemini-helium | cloud gemini | ok | 0.998 | 0.995–1.000 | 1× | 1.89 s | 1.97 s | — | $0.15 |

**Browser vs reference** (fields)

| Run | Reference | Δ | 95% CI (Δ) | Same output | Failed only here |
|---|---|---:|---:|---:|---:|
| extraction/lfm3-1.7b-tjs-webgpu/chrome | extraction/lfm3-1.7b-native/node | -0.002 | [-0.005, +0.000] | 99.3% | 0 |
| extraction/qwen3.5-0.8b-tjs-webgpu/chrome | extraction/qwen3.5-0.8b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| extraction/qwen3.5-0.8b-tjs-wasm/chrome | extraction/qwen3.5-0.8b-native/node | -0.922 ⚠️ | [-0.942, -0.900] | — | 150 |
| extraction/qwen3-0.6b-tjs-wasm/chrome | extraction/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| extraction/qwen3-0.6b-tjs-webgpu/chrome | extraction/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |

## translation

| Backend | Model | Browser | Status | chrF | 95% CI | Repeats | TTFT p50 | Latency p50 | Tokens/s p50 | Cost |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 160.0.8195.45 | ok | 0.827 | 0.806–0.848 | 3× (100.0% same) | 186 ms | 416 ms | 50.7 | — |
| gemini-nano-greedy | v3Nano | chrome 160.0.8195.45 | ok | 0.823 | 0.802–0.845 | 3× (100.0% same) | 186 ms | 404 ms | 51.2 | — |
| chrome-translator | TranslateKit | chrome 160.0.8195.45 | ok | 0.812 | 0.790–0.833 | 1× | 3 ms | 3 ms | — | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.813 | 0.790–0.836 | 1× | 90 ms | 405 ms | 38.3 | — |
| qwen3.5-2b-webllm | Qwen3.5-2B-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.672 | 0.646–0.698 | 1× | 83 ms | 292 ms | 58.5 | — |
| lfm3-1.7b-tjs-webgpu | onnx-community/LFM3-1.7B-ONNX · q4f16 · webgpu | chrome 160.0.8195.45 | ok | 0.605 | 0.570–0.640 | 1× | 67 ms | 186 ms | 123.6 | — |
| qwen3.5-0.8b-tjs-webgpu | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.579 | 0.554–0.602 | 1× | 58 ms | 182 ms | 111.8 | — |
| qwen3.5-0.8b-tjs-wasm | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · wasm | chrome 160.0.8195.45 | load error | 0.000 | — | 1× | — | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 160.0.8195.45 | ok | 0.467 | 0.441–0.492 | 1× | 471 ms | 1.99 s | 8.6 | — |
| qwen3-0.6b-tjs-webgpu | onnx-community/Qwen3-0.6B-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.467 | 0.441–0.492 | 1× | 58 ms | 172 ms | 118.8 | — |
| gemma4-builtin | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.803 | 0.781–0.825 | 3× (100.0% same) | 108 ms | 225 ms | 95.7 | — |
| gemma4-greedy | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.806 | 0.784–0.828 | 3× (100.0% same) | 108 ms | 225 ms | 95.6 | — |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 160.0.8195.45 | ok | 0.812 | 0.791–0.833 | 3× (100.0% same) | 115 ms | 201 ms | 115.9 | — |
| edge-builtin | Aion-1.1-Instruct | edge 161.0.4465.0 | ok | 0.727 | 0.702–0.752 | 3× (100.0% same) | 45 ms | 154 ms | 110.2 | — |
| edge-translator | EdgeTranslateKit | edge 161.0.4465.0 | ok | 0.830 | 0.809–0.850 | 1× | 6 ms | 11 ms | 2801.1 | — |
| lfm3-1.7b-native | onnx-community/LFM3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.597 | 0.563–0.634 | 1× | 181 ms | 403 ms | 67.2 | — |
| qwen3.5-0.8b-native | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · cpu | node 26.13.1 | ok | 0.579 | 0.554–0.602 | 1× | 112 ms | 386 ms | 49.9 | — |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.467 | 0.441–0.492 | 1× | 100 ms | 330 ms | 57.0 | — |
| gemini-helium | gemini-helium | cloud gemini | ok | 0.894 | 0.876–0.910 | 1× | 2.10 s | 2.15 s | — | $0.21 |

**Browser vs reference** (chrF)

| Run | Reference | Δ | 95% CI (Δ) | Same output | Failed only here |
|---|---|---:|---:|---:|---:|
| translation/lfm3-1.7b-tjs-webgpu/chrome | translation/lfm3-1.7b-native/node | +0.008 | [-0.006, +0.024] | 65.5% | 0 |
| translation/qwen3.5-0.8b-tjs-webgpu/chrome | translation/qwen3.5-0.8b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| translation/qwen3.5-0.8b-tjs-wasm/chrome | translation/qwen3.5-0.8b-native/node | -0.579 ⚠️ | [-0.602, -0.554] | — | 200 |
| translation/qwen3-0.6b-tjs-wasm/chrome | translation/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| translation/qwen3-0.6b-tjs-webgpu/chrome | translation/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |

## triage

| Backend | Model | Browser | Status | decisions | 95% CI | Repeats | TTFT p50 | Latency p50 | Tokens/s p50 | Cost |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 160.0.8195.45 | ok | 0.704 | 0.662–0.744 | 3× (100.0% same) | 589 ms | 986 ms | 45.5 | — |
| gemini-nano-greedy | v3Nano | chrome 160.0.8195.45 | ok | 0.729 | 0.687–0.769 | 3× (100.0% same) | 602 ms | 1.00 s | 45.0 | — |
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 160.0.8195.45 | ok | 0.456 | 0.416–0.496 | 1× | 29 ms | 29 ms | — | — |
| gemma4-e2b-webllm | gemma-4-E2B-it-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.758 | 0.716–0.796 | 1× | 546 ms | 1.24 s | 27.6 | — |
| qwen3.5-2b-webllm | Qwen3.5-2B-q4f16_1-MLC · q4f16_1 | chrome 160.0.8195.45 | ok | 0.642 | 0.593–0.691 | 1× | 378 ms | 923 ms | 53.2 | — |
| lfm3-1.7b-tjs-webgpu | onnx-community/LFM3-1.7B-ONNX · q4f16 · webgpu | chrome 160.0.8195.45 | ok | 0.616 | 0.573–0.660 | 1× | 221 ms | 447 ms | 114.8 | — |
| qwen3.5-0.8b-tjs-webgpu | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.493 | 0.449–0.536 | 1× | 184 ms | 449 ms | 109.4 | — |
| qwen3.5-0.8b-tjs-wasm | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · wasm | chrome 160.0.8195.45 | load error | 0.000 | — | 1× | — | — | — | — |
| qwen3-0.6b-tjs-wasm | onnx-community/Qwen3-0.6B-ONNX · q4 · wasm | chrome 160.0.8195.45 | ok | 0.558 | 0.518–0.598 | 1× | 3.01 s | 6.13 s | 8.0 | — |
| qwen3-0.6b-tjs-webgpu | onnx-community/Qwen3-0.6B-ONNX · q4 · webgpu | chrome 160.0.8195.45 | ok | 0.558 | 0.518–0.598 | 1× | 224 ms | 479 ms | 98.7 | — |
| decisions-language-model | DecisionModel (language-model) | chrome-cpu 160.0.8195.45 | ok | 0.629 | 0.591–0.664 | 1× | 1.97 s | 1.97 s | — | — |
| gemma4-builtin | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.733 | 0.693–0.771 | 3× (100.0% same) | 195 ms | 383 ms | 95.6 | — |
| gemma4-greedy | gemma4 | chrome-gemma4 160.0.8195.45 | ok | 0.731 | 0.691–0.769 | 3× (100.0% same) | 195 ms | 383 ms | 95.6 | — |
| gemma4-greedy | gemma4 | chrome-gemma4-mtp 160.0.8195.45 | ok | 0.729 | 0.689–0.767 | 3× (100.0% same) | 204 ms | 297 ms | 160.1 | — |
| edge-builtin | Aion-1.1-Instruct | edge 161.0.4465.0 | ok | 0.567 | 0.513–0.616 | 3× (100.0% same) | 299 ms | 502 ms | 98.2 | — |
| decisions-language-model | DecisionModel (language-model) | edge 161.0.4465.0 | ok | 0.520 | 0.478–0.562 | 1× | 256 ms | 256 ms | — | — |
| lfm3-1.7b-native | onnx-community/LFM3-1.7B-ONNX · q4f16 · cpu | node 26.13.1 | ok | 0.602 | 0.558–0.647 | 1× | 979 ms | 1.37 s | 63.6 | — |
| qwen3.5-0.8b-native | onnx-community/Qwen3.5-0.8B-Text-ONNX · q4 · cpu | node 26.13.1 | ok | 0.493 | 0.449–0.536 | 1× | 520 ms | 1.12 s | 48.8 | — |
| qwen3-0.6b-native | onnx-community/Qwen3-0.6B-ONNX · q4 · cpu | node 26.13.1 | ok | 0.558 | 0.518–0.598 | 1× | 485 ms | 1.00 s | 48.3 | — |
| gemini-helium | gemini-helium | cloud gemini | ok | 0.842 | 0.813–0.869 | 1× | 2.07 s | 2.09 s | — | $0.17 |

**Browser vs reference** (decisions)

| Run | Reference | Δ | 95% CI (Δ) | Same output | Failed only here |
|---|---|---:|---:|---:|---:|
| triage/lfm3-1.7b-tjs-webgpu/chrome | triage/lfm3-1.7b-native/node | +0.013 | [-0.007, +0.033] | 66.7% | 0 |
| triage/qwen3.5-0.8b-tjs-webgpu/chrome | triage/qwen3.5-0.8b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| triage/qwen3.5-0.8b-tjs-wasm/chrome | triage/qwen3.5-0.8b-native/node | -0.493 ⚠️ | [-0.536, -0.449] | — | 150 |
| triage/qwen3-0.6b-tjs-wasm/chrome | triage/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
| triage/qwen3-0.6b-tjs-webgpu/chrome | triage/qwen3-0.6b-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |
