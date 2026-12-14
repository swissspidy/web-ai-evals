# Built-in AI on a CPU-only Linux VM

> Google Chrome 158.0.8127.88 Stable (the latest release when run), CPU-only Linux VM (4 cores, 16 GB), force-cpu preset, full suites.

> Translator API: Translator.create() succeeds but every translate() call fails with "UnknownError: Other generic failures occurred.", also in a second run after the language pack had installed. Not yet reproduced elsewhere; on Chrome 154 the same VM type got chrF 0.854.

> The Decisions API cells (and Gemini Nano on triage) come from a second run on the same VM type and Chrome version later that day, merged into this one.

> Corrected after the run: chrome-translator no longer shows Gemini Nano’s v3Nano label (Chrome’s Translator API uses TranslateKit).

## sentiment

| Backend | Model | Browser | Status | accuracy | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.900 | 1.10 s | 1.13 s | 70.4 |
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 158.0.8127.88 | ok | 0.767 | 88 ms | 88 ms | — |
| decisions-language-model | DecisionModel (language-model) | chrome 158.0.8127.88 | ok | 0.903 | 1.67 s | 1.67 s | — |

## summarization

| Backend | Model | Browser | Status | rougeL | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.300 | 1.23 s | 5.94 s | 13.2 |
| chrome-summarizer | v3Nano | chrome 158.0.8127.88 | ok | 0.317 | 1.58 s | 7.13 s | 96.9 |

## extraction

| Backend | Model | Browser | Status | fields | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.973 | 1.52 s | 4.84 s | 12.5 |

## translation

| Backend | Model | Browser | Status | chrF | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.772 | 1.03 s | 2.18 s | 15.6 |
| chrome-translator | Google Chrome built-in | chrome 158.0.8127.88 | 0/200 ok | 0.000 | — | — | — |

## triage

| Backend | Model | Browser | Status | decisions | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 158.0.8127.88 | ok | 0.494 | 92 ms | 92 ms | — |
| decisions-language-model | DecisionModel (language-model) | chrome 158.0.8127.88 | ok | 0.628 | 4.39 s | 4.37 s | — |
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.722 | 1.05 s | 2.52 s | 12.1 |
