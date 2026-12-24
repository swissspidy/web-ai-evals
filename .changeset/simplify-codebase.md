---
"web-ai-evals": minor
---

Streamline the codebase by removing dead/unverified features and secondary subsystems:

- **Removed dead & unverified surfaces:** dropped `classifier`, `writer`, and `rewriter` adapters (and `writing-apis` preset), unused `embeddingSimilarity` and `llmJudge` scorers, unused `supports()` page RPC, `coldStarts` measurement, `memory` / JS heap sampling, and WebLLM `logprobs` capture.
- **Streamlined native Node worker:** removed Bun runtime support and consolidated `native-adapters.ts` into `native.ts`, keeping the Node child-process worker watchdog for hard timeouts and crashes.
- **Removed standalone add-ons:** dropped `web-ai-evals/promptfoo` provider, cloud backends (`backend.claude`, `backend.gemini`, `backend.openai`, `costOf`, `@anthropic-ai/sdk` peer dependency), browser freshness checks (`--require-latest`, `checkLatest`, `requireLatest`, exit code 3), and secondary CLI commands (`nightly`, `merge`, `serve`, plus `chrome://on-device-internals` scraping in `doctor`).
- **Simplified `init` and internals:** replaced the interactive TTY `init` wizard with a static starter template; deduplicated profile manifest lookups in `host.ts`, backend option spreading in `backends.ts`, and dark-mode CSS in `html.ts`.
