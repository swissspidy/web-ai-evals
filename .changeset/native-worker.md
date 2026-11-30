---
'web-ai-evals': minor
---

Native backends run in a child process that is killed and replaced when a load or request overruns its timeout, so a hung Transformers.js call (model construction, zero-shot classification) no longer blocks the run or overlaps later cells. They can now also run in Bun: `runtime: 'bun'` (cells use the browser id `bun`), `backend.transformers(model, { runtime: 'bun' })` and `withNativeReference(spec, { runtime: 'bun' })`. Bun is found on the PATH or via `WAE_BUN`.
