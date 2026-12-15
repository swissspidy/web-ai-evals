---
'web-ai-evals': patch
---

Open a fresh browser page before the next `BrowserSession.load()` after an in-page runtime (`transformers` or `webllm`) or a failed/timed-out load, so an unshrinkable or exhausted Wasm heap (such as ONNX Runtime Web after `std::bad_alloc`) cannot spill over into the following backend. `resetPage()` now opens the replacement tab before closing the old one so closing the last tab does not exit a headful browser.
