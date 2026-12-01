---
'web-ai-evals': minor
---

Cloud models as backends (opt-in: nothing calls a cloud API unless a config lists one): `backend.claude()` (Anthropic API, through `@anthropic-ai/sdk`, an optional peer dependency), `backend.gemini()` (Gemini API) and `backend.openai()` (any OpenAI-compatible Chat Completions API, `baseUrl` for other providers and local servers). They run once per run as the browser id `cloud`, with the same prompts, structured output, timing and scorers as the on-device models. Options: `effort` (mapped to each provider's thinking control), `prices` (Belay's shape; each answer records `costUsd`), `apiKeyEnv`, `baseUrl`, `maxTokens`, `structuredOutput`, Claude's server-side refusal `fallbacks` (on by default), `body`. Keys come only from environment variables; a spec with an `apiKey` option is refused. New exports: `costOf` and the cloud option types.
