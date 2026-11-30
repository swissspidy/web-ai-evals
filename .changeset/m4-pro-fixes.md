---
'web-ai-evals': patch
---

Fixes from the first full Apple M4 Pro run:

- `decide` tasks: the default prompt puts the text before the questions and shows the exact JSON shape to answer in. Small models answer much more accurately this way (triage, 60 tickets: Qwen3 1.7B 0.28 → 0.61, Qwen3 0.6B 0.00 → 0.57); Gemini Nano, whose output is already held to a JSON schema, moves from 0.72 to 0.67.
- Gemma 4 is named correctly in run files when Chrome keeps its files somewhere other than where the version check looked (Chrome 159); the ledger's requested Gemma 4 asset is used as a fallback.
- Run notes appear in the Markdown summary too.
- HTML report: long outputs open in a disclosure (keyboard and touch), Escape dismisses chart tooltips, and point labels stay inside the chart.
- Edge's version is reported from its own brand, not the Chromium version it's built on.
- `wae diff --browsers` no longer flags Chrome's device state (performance class, VRAM, crash count) as a model change, nor the cells only one of the two browsers runs; those are listed as unmatched cells.
- Transformers.js in the page explains the "ArrayBuffer size exceeds the supported range" error: a single model file over 2 GB can't be loaded in a browser.
- `wae run` and `wae nightly` exit with code 4, and name the browser, when a browser failed to launch. Before, the run exited 0 with that browser's cells silently missing.
