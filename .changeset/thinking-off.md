---
'web-ai-evals': minor
---

Reasoning models answer without thinking by default: Transformers.js and WebLLM get `enable_thinking: false` for the chat template, and a leading `<think>…</think>` block is stripped from outputs. `thinking: true` on `backend.transformers()` / `backend.webllm()` (or `options.thinking`) turns reasoning back on. The showcase now covers Gemma 4 E2B and Qwen3 1.7B on WebLLM, Qwen3 1.7B and 0.6B on Transformers.js with native references, Gemma 4 as Chrome's built-in model and Phi-4-mini in Edge Dev; `scripts/run-mac-benchmarks.sh` runs it on an Apple silicon Mac.
