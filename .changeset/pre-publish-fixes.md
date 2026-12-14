---
'web-ai-evals': patch
---

Pre-publish reliability fixes:

- Stamp the resolved prompt template (`task.prompt ?? DEFAULT_PROMPTS[task.type]`) into every cell's `task` via `resolveTask()`, detect default prompt drift in `cellStale()`, and flag `task.prompt` changes in `diffRuns()`.
- Remove `'translator'` from `BUILT_IN_KINDS` in `BrowserSession` so `chrome-translator` is no longer mislabeled as `v3Nano`; track TranslateKit/language-pack versions via `translatorModelVersions()` and Decisions API versions via `decisionModelVersions()`.
- Suppress `tokensPerSecond` summaries and report columns when `tokensPerSecondBasis === 'chunks'` on tiny sample sizes (e.g. a sentence-chunked translator emitting two chunks on 6 of 200 inputs).
- Remove the misleading `npm install -D @mlc-ai/web-llm` comment from `web-ai-evals init` (WebLLM is bundled in the page runtime).
