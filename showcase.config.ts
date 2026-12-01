import { backend, defineConfig, withNativeReference, type BrowserChannel, type BrowserConfig } from 'web-ai-evals';
import { allSuites, triage } from 'web-ai-evals/suites';

/**
 * The side-by-side showcase: the browsers' built-in models against open-weight
 * models in the page, on the same suites. Made for a machine with a GPU (an
 * Apple silicon Mac is ideal); scripts/run-mac-benchmarks.sh runs it end to end.
 *
 *   pnpm wae doctor --config showcase.config.ts
 *   pnpm wae run --config showcase.config.ts
 *
 * Each backend only runs where it can; unavailable cells are reported with the reason.
 *
 * Built-in:   Gemini Nano (Chrome), Gemma 4 (Chrome flag) with and without Multi-Token
 *             Prediction, the Decisions API (EmbeddingGemma and the built-in model), Phi-4-mini (Edge Dev),
 *             Chrome's Summarizer and Translator APIs.
 * In-page:    Gemma 4 E2B and Qwen3 1.7B on WebLLM (WebGPU); Qwen3 1.7B on
 *             Transformers.js WebGPU and Qwen3 0.6B on Transformers.js Wasm, each with
 *             the same weights run natively in Node as a reference.
 * Cloud:      opt-in (WAE_CLOUD=1, paid API calls): Claude Opus 5.5 and Gemini 3.8 Flash,
 *             for comparison with a cloud model. They need ANTHROPIC_API_KEY and GEMINI_API_KEY.
 *
 * Environment switches (all optional):
 *   WAE_FORCE_CPU=1       force Chrome's on-device model onto its CPU backend
 *   WAE_UNSAFE_WEBGPU=1   enable WebGPU on Linux / software adapters
 *   WAE_BROWSERS=chrome   comma-separated subset of browser ids (chrome, chrome-cpu, chrome-gemma4,
 *                         chrome-gemma4-mtp, edge)
 *   WAE_EDGE_CHANNEL=msedge  Edge channel for the edge browser (default msedge-dev)
 *   WAE_LIMIT=10          only the first N examples per suite (also: --limit)
 *   WAE_CLOUD=1           also run the cloud models (paid API calls; off by default)
 */
const presets = [
  ...(process.env.WAE_FORCE_CPU ? ['force-cpu'] : []),
  ...(process.env.WAE_UNSAFE_WEBGPU ? ['unsafe-webgpu'] : []),
];

const browsers = ([
  // `decisions` turns on just the Decisions API (DecisionModel); Gemini Nano is unaffected.
  { id: 'chrome', channel: 'chrome', presets: [...presets, 'decisions'] },
  // The same Chrome on its on-device model's CPU backend, in its own profile: the Decisions
  // API's language-model backend only runs there (Chrome 158–159).
  { id: 'chrome-cpu', channel: 'chrome', presets: [...new Set([...presets, 'force-cpu']), 'decisions'] },
  // Same Chrome with chrome://flags/#gemma4-for-built-in-ai on, in its own profile, so the
  // built-in APIs run Gemma 4 instead of Gemini Nano. Needs a GPU (see docs/browser-automation.md).
  // `sampling-mode` allows greedy sampling, so it can be compared with the MTP browser below.
  { id: 'chrome-gemma4', channel: 'chrome', presets: [...presets, 'gemma4', 'sampling-mode'] },
  // Gemma 4 with Multi-Token Prediction (chrome://flags/#built-in-ai-mtp), in its own profile.
  // The same backends run in both Gemma 4 browsers, so the diff shows what MTP changes.
  { id: 'chrome-gemma4-mtp', channel: 'chrome', presets: [...presets, 'gemma4', 'mtp'] },
  // Edge's built-in model is Phi-4-mini; the Prompt API is in Edge Dev/Canary behind a flag
  // (edge://flags, "Prompt API for Phi mini"), which the profile keeps once set.
  // WAE_EDGE_CHANNEL picks another installed channel (msedge, msedge-beta, msedge-canary).
  { id: 'edge', channel: (process.env.WAE_EDGE_CHANNEL || 'msedge-dev') as BrowserChannel, presets },
] satisfies BrowserConfig[]).filter((b) => !process.env.WAE_BROWSERS || process.env.WAE_BROWSERS.split(',').includes(b.id));

const generation = { maxTokens: 256, temperature: 0 };

// USD per million tokens, to report what each cloud answer cost. From claude.com/pricing (checked
// 2026-09-29) and ai.google.dev/gemini-api/docs/pricing (checked 2026-10-08; Gemini 3.8 Flash's
// price doubles on 2027-01-01). Keyed by the model that answered: a Claude refusal is re-run on a
// fallback model, priced at its own rates.
const claudePrices = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
};
const geminiPrices = { 'gemini-3.8-flash': { input: 0.75, output: 3.75, cacheRead: 0.075 } };

export default defineConfig({
  name: 'Built-in AI vs in-page models',
  browsers,
  backends: [
    // Built-in models.
    backend.promptApi({ id: 'gemini-nano', browsers: ['chrome'] }),
    backend.promptApi({ id: 'gemma4-builtin', browsers: ['chrome-gemma4'] }),
    // Greedy sampling: the Prompt API only uses MTP with it, so this pair isolates MTP.
    backend.promptApi({ id: 'gemma4-greedy', generation: { samplingMode: 'most-predictable' }, browsers: ['chrome-gemma4', 'chrome-gemma4-mtp'] }),
    backend.summarizer({ id: 'gemma4-summarizer', browsers: ['chrome-gemma4', 'chrome-gemma4-mtp'] }),
    // The Decisions API: single-pass scoring of the triage questions and of sentiment labels,
    // on EmbeddingGemma and on the built-in language model.
    backend.decisionModel({ backend: 'embedding-gemma-v1', browsers: ['chrome'] }),
    backend.decisionModel({ backend: 'language-model', browsers: ['chrome-cpu'] }),
    backend.promptApi({ id: 'phi-4-mini', browsers: ['edge'] }),
    // Chrome's task APIs, on the suites they support (others are skipped).
    backend.summarizer({ id: 'chrome-summarizer', browsers: ['chrome'] }),
    backend.translator({ id: 'chrome-translator', browsers: ['chrome'] }),

    // Open-weight models in the page. Reasoning (Qwen3's <think>) is off: evals score the answer.
    backend.webllm('gemma-4-E2B-it-q4f16_1-MLC', { id: 'gemma4-e2b-webllm', generation, browsers: ['chrome'] }),
    backend.webllm('Qwen3-1.7B-q4f16_1-MLC', { id: 'qwen3-1.7b-webllm', generation, browsers: ['chrome'] }),
    // Transformers.js, each with the same weights and dtype run natively in Node as a reference,
    // so the report shows whether the browser build keeps the model's quality.
    // q4f16, not q4: model_q4.onnx is a single 2.15 GB file, over the 2 GB a browser can load in one buffer.
    // Even q4f16 (one 1.43 GB file) fails in the page: ONNX Runtime Web's 32-bit Wasm heap (4 GB) can't
    // hold the file and its parsed weights while creating the session (std::bad_alloc, Chrome 159). It
    // stays here as a recorded result; Qwen3 1.7B runs in the page on WebLLM, and natively.
    ...withNativeReference(
      backend.transformers('onnx-community/Qwen3-1.7B-ONNX', { id: 'qwen3-1.7b-tjs-webgpu', device: 'webgpu', dtype: 'q4f16', generation, browsers: ['chrome'] }),
      { id: 'qwen3-1.7b-native' },
    ),
    // Cloud models, only with WAE_CLOUD=1: they are paid API calls. Low effort: these tasks
    // need little reasoning.
    ...(process.env.WAE_CLOUD
      ? [backend.claude('claude-opus-5-5', { effort: 'low', prices: claudePrices }), backend.gemini('gemini-3.8-flash', { effort: 'low', prices: geminiPrices })]
      : []),
    // Qwen3 0.6B with the same q4 weights three ways: WebGPU and Wasm in the page, and natively in Node,
    // so the report shows what the GPU buys and whether either browser build changes the answers.
    ...withNativeReference(
      backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { id: 'qwen3-0.6b-tjs-wasm', device: 'wasm', dtype: 'q4', generation, browsers: ['chrome'] }),
      { id: 'qwen3-0.6b-native' },
    ),
    backend.transformers('onnx-community/Qwen3-0.6B-ONNX', {
      id: 'qwen3-0.6b-tjs-webgpu',
      device: 'webgpu',
      dtype: 'q4',
      generation,
      browsers: ['chrome'],
      reference: 'qwen3-0.6b-native',
    }),
  ],
  suites: [...allSuites, triage].map((s) => ({ ...s, limit: process.env.WAE_LIMIT ? Number(process.env.WAE_LIMIT) : undefined })),
  // WAE_OUT_DIR: where run files go (scripts/run-mac-benchmarks.sh points it at the report folder).
  run: { timeoutMs: 180_000, retries: 1, ...(process.env.WAE_OUT_DIR ? { outDir: process.env.WAE_OUT_DIR } : {}) },
});
