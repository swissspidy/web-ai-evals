# Built-in AI on a CPU-only Linux VM

> Google Chrome 158.0.8127.88 Stable (the latest release when run), CPU-only Linux VM (4 cores, 16 GB), force-cpu preset, full suites.

> Translator API: Translator.create() succeeds but every translate() call fails with "UnknownError: Other generic failures occurred.", also in a second run after the language pack had installed. Not yet reproduced elsewhere; on Chrome 154 the same VM type got chrF 0.854.

> The Decisions API cells (and Gemini Nano on triage) come from a second run on the same VM type and Chrome version later that day, merged into this one.

> Corrected after the run: chrome-translator no longer shows Gemini Nano’s v3Nano label (Chrome’s Translator API uses TranslateKit).

> Archived Chrome 158 snapshot (2026-11-30, before summarization grew from 60 to 100 and triage from 60 to 150). Corrected 2026-12-20: removed pre-fix tokens/s from the five cells recorded before first-chunk and empty-input framing-token subtraction (sentiment, summarization, extraction and translation on gemini-nano, plus chrome-summarizer, whose hidden ~464-token template inflated it to 96.9 tok/s and whose +5 Prompt API framing tokens inflated 1-token sentiment to 70.4 tok/s). Raw outputTokens on those cells and triage/gemini-nano still include those framing tokens; triage/gemini-nano tokens/s is kept because it already subtracted the first chunk. Re-rendered with 95% confidence intervals.

## sentiment

| Backend | Model | Browser | Status | accuracy | 95% CI | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.900 | 0.861–0.929 | 1.10 s | 1.13 s | — |
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 158.0.8127.88 | ok | 0.767 | 0.716–0.811 | 88 ms | 88 ms | — |
| decisions-language-model | DecisionModel (language-model) | chrome 158.0.8127.88 | ok | 0.903 | 0.865–0.932 | 1.67 s | 1.67 s | — |

## summarization

| Backend | Model | Browser | Status | rougeL | 95% CI | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.300 | 0.284–0.318 | 1.23 s | 5.94 s | — |
| chrome-summarizer | v3Nano | chrome 158.0.8127.88 | ok | 0.317 | 0.296–0.339 | 1.58 s | 7.13 s | — |

## extraction

| Backend | Model | Browser | Status | fields | 95% CI | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.973 | 0.960–0.985 | 1.52 s | 4.84 s | — |

## translation

| Backend | Model | Browser | Status | chrF | 95% CI | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|---:|
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.772 | 0.748–0.796 | 1.03 s | 2.18 s | — |
| chrome-translator | TranslateKit | chrome 158.0.8127.88 | 0/200 ok | 0.000 | — | — | — | — |

## triage

| Backend | Model | Browser | Status | decisions | 95% CI | TTFT p50 | Latency p50 | Tokens/s p50 |
|---|---|---|---|---:|---:|---:|---:|---:|
| decisions-embedding-gemma-v1 | DecisionModel (embedding-gemma-v1) | chrome 158.0.8127.88 | ok | 0.494 | 0.439–0.556 | 92 ms | 92 ms | — |
| decisions-language-model | DecisionModel (language-model) | chrome 158.0.8127.88 | ok | 0.628 | 0.572–0.683 | 4.37 s | 4.37 s | — |
| gemini-nano | v3Nano | chrome 158.0.8127.88 | ok | 0.722 | 0.656–0.789 | 1.05 s | 2.52 s | 12.2 |
