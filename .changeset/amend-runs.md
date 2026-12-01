---
'web-ai-evals': minor
---

Keep one run per machine up to date instead of starting over:

- `run --resume <run.json> --retry` also runs the selected cells that failed (the model did not load, or no example ran) or no longer match the config (a changed dataset, example count, task or backend settings) again, replacing them in place; `--rerun` runs all selected cells again. A plain `--resume` lists the cells that no longer match the config.
- When resuming, a browser with nothing left to run is not launched, earlier notes about a browser that now launches are dropped, and a browser update between runs is noted.
- `merge <run.json> <more.json...>` folds runs made separately on the same machine into one (later cells replace earlier ones with the same key) and warns when the machines differ.
- New exports: `mergeRuns`, `cellFailed`, `cellStale`, `cellSelected`.
- `backend.mock()` keeps its `generation` option (it was dropped).
