---
'web-ai-evals': patch
---

The HTML report now draws a browser vs reference chart above the parity table, and a calibration (reliability) chart for Decisions API backends. The calibration chart needs the expected answers, which `report` reads from the run's dataset files when they are found unchanged (pass them to `renderReport` as `examples`, or use `loadRunExamples`).
