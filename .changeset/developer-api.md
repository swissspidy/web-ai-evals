---
'web-ai-evals': minor
---

Developer experience: `backend.promptApi()`, `backend.summarizer()`, `backend.translator()`, `backend.transformers(model, opts)`, `backend.webllm(model)` and friends build typed backend specs; the example suites ship in the package as `web-ai-evals/suites`; a suite's `dataset` can be an array of examples; `browsers` defaults to `['chrome']`; `runEvals()` accepts a config straight from `defineConfig()`; `web-ai-evals init` writes a starter config; and commands find `evals.config.{ts,mts,js,mjs}` without `--config`.
