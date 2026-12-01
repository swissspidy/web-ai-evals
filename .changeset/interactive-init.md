---
'web-ai-evals': minor
---

`web-ai-evals init` asks what to evaluate when run in a terminal: which built-in AI APIs (Prompt, Summarizer, Translator, Decisions), an optional open-weight model (Qwen3 0.6B on Transformers.js with a native reference, or Qwen3 1.7B on WebLLM), which example suites and Chrome channels, and whether the machine has a GPU (otherwise it adds the `force-cpu` preset). `--yes` or a non-interactive shell writes the default starter. `renderInitConfig()` and `promptInitChoices()` are exported. When the Decisions API's `language-model` backend is unavailable, `doctor` suggests trying Chrome's CPU backend.
