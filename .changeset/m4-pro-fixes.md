---
'web-ai-evals': patch
---

Fixes from the first full Apple M4 Pro run:

- `decide` tasks: the default prompt puts the text before the questions and shows the exact JSON shape to answer in. Small models answer more accurately this way (Qwen3 1.7B: 0.42 → 0.52 on 20 triage tickets).
- Gemma 4 is named correctly in run files when Chrome keeps its files somewhere other than where the version check looked (Chrome 159); the ledger's requested Gemma 4 asset is used as a fallback.
- Edge's version is reported from its own brand, not the Chromium version it's built on.
- `wae diff --browsers` no longer flags Chrome's device state (performance class, VRAM, crash count) as a model change, nor the cells only one of the two browsers runs; those are listed as unmatched cells.
- Transformers.js in the page explains the "ArrayBuffer size exceeds the supported range" error: a single model file over 2 GB can't be loaded in a browser.
- `wae run` and `wae nightly` exit with code 4, and name the browser, when a browser failed to launch. Before, the run exited 0 with that browser's cells silently missing.
