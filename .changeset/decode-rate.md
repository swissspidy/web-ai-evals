---
'web-ai-evals': patch
---

Decode throughput (`tokensPerSecond`) now counts tokens and time over the same events: per-token callbacks from Transformers.js and WebLLM, otherwise text chunks with the tokens already in the first chunk left out. Streamers that buffer several tokens before their first text no longer inflate the rate. `tokensPerSecondBasis` records whether tokens or only chunks were counted.
