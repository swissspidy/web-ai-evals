---
'web-ai-evals': minor
---

Support the Decisions API (`DecisionModel`) and Multi-Token Prediction.

- New `decision` backend kind (`backend.decisionModel({ backend })`) for `DecisionModel`, with its DevTrial backends `embedding-gemma-v1` and `language-model`; it serves `decide` and `classify` tasks and keeps the probabilities and confidence in `extra.decision`.
- New `decide` task type: `task.questions` (`boolean`, `choice`, `score`), `expected` keyed by question id. The Prompt API, WebLLM, Transformers.js and the mock answer it as JSON constrained to the options (`decisionJsonSchema`, `parseDecisions`).
- New `decisions()` scorer: share of questions right, per-question accuracy, MAE on score questions, and calibration (Brier score, ECE, mean confidence) from the Decisions API's probabilities. Scorers now get each result's `extra`.
- New bundled `triage` suite (60 support tickets: category, urgency, frustration).
- New presets: `decisions` (`AIDecisionModelAPI`) and `mtp` (speculative decoding with Gemma 4). The showcase and the Mac script compare Gemma 4 with and without MTP.
