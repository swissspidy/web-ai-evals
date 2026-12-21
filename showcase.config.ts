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
 * Built-in:   Gemini Nano (Chrome, default and greedy), Gemma 4 (Chrome flag) with and
 *             without Multi-Token Prediction, Edge's built-in model (Aion Instruct in Edge
 *             Dev), Chrome's and Edge's Summarizer and Translator APIs, and the Decisions
 *             API (EmbeddingGemma on Chrome GPU, language-model on Chrome CPU and Edge GPU).
 * In-page:    Gemma 4 E2B and Qwen3.5 2B on WebLLM (WebGPU); LFM3 1.7B, Qwen3.5 0.8B and
 *             Qwen3 0.6B on Transformers.js (WebGPU, plus Wasm for Qwen3 0.6B and Qwen3.5
 *             0.8B), each paired with the same weights run natively in Node as a reference.
 * Cloud:      opt-in (WAE_CLOUD=1, or WAE_CLOUD=gemini / claude; paid API calls): Claude
 *             Opus 5.5 and Gemini Helium, for comparison with a cloud model. They need
 *             ANTHROPIC_API_KEY and GEMINI_API_KEY.
 *
 * Environment switches (all optional):
 *   WAE_FORCE_CPU=1         force Chrome's on-device model onto its CPU backend
 *   WAE_UNSAFE_WEBGPU=1     enable WebGPU on Linux / software adapters
 *   WAE_BROWSERS=chrome     comma-separated subset of browser ids (chrome, chrome-cpu,
 *                           chrome-gemma4, chrome-gemma4-mtp, edge)
 *   WAE_EDGE_CHANNEL=msedge Edge channel for the edge browser (default msedge-dev)
 *   WAE_LIMIT=10            only the first N examples per suite (also: --limit)
 *   WAE_BUILTIN_REPEATS=3   repeats for built-in generative backends (default 1; 3 measures sampling variance)
 *   WAE_CLOUD=1             also run cloud models (1 = all, or comma-separated: claude,gemini)
 */
const presets = [
  ...(process.env.WAE_FORCE_CPU ? ['force-cpu'] : []),
  ...(process.env.WAE_UNSAFE_WEBGPU ? ['unsafe-webgpu'] : []),
];

const browsers = ([
  // `decisions` turns on the Decisions API (DecisionModel); `sampling-mode` allows
  // `most-predictable` for gemini-nano-greedy (default gemini-nano stays `balanced`).
  { id: 'chrome', channel: 'chrome', presets: [...presets, 'decisions', 'sampling-mode'] },
  // The same Chrome on its on-device model's CPU backend, in its own profile: in Chrome,
  // the Decisions API's language-model backend only runs there (verified on Chrome 158–160).
  { id: 'chrome-cpu', channel: 'chrome', presets: [...new Set([...presets, 'force-cpu']), 'decisions'] },
  // Same Chrome with chrome://flags/#gemma4-for-built-in-ai on, in its own profile, so the
  // built-in APIs run Gemma 4 instead of Gemini Nano. Needs a GPU (see docs/browser-automation.md).
  // `sampling-mode` allows greedy sampling, so it can be compared with the MTP browser below.
  { id: 'chrome-gemma4', channel: 'chrome', presets: [...presets, 'gemma4', 'sampling-mode'] },
  // Gemma 4 with Multi-Token Prediction (chrome://flags/#built-in-ai-mtp), in its own profile.
  // The same backends run in both Gemma 4 browsers, so the diff shows what MTP changes.
  { id: 'chrome-gemma4-mtp', channel: 'chrome', presets: [...presets, 'gemma4', 'mtp'] },
  // Edge's built-in model (Aion Instruct, formerly Phi-4-mini); Prompt, Summarizer and Decisions
  // APIs are behind flags in edge://flags, which the profile keeps once set.
  // WAE_EDGE_CHANNEL picks another installed channel (msedge, msedge-beta, msedge-canary).
  { id: 'edge', channel: (process.env.WAE_EDGE_CHANNEL || 'msedge-dev') as BrowserChannel, presets },
] satisfies BrowserConfig[]).filter((b) => !process.env.WAE_BROWSERS || process.env.WAE_BROWSERS.split(',').includes(b.id));

const generation = { maxTokens: 256, temperature: 0 };
const builtinRepeats = process.env.WAE_BUILTIN_REPEATS ? Number(process.env.WAE_BUILTIN_REPEATS) : undefined;
const cloudEnv = process.env.WAE_CLOUD?.trim();
const wantCloud = (name: 'claude' | 'gemini') =>
  !!cloudEnv && (cloudEnv === '1' || cloudEnv === 'true' || cloudEnv.split(',').map((s) => s.trim()).includes(name));

// USD per million tokens, to report what each cloud answer cost. From claude.com/pricing and
// ai.google.dev/gemini-api/docs/pricing (checked 2026-12-20). Claude is keyed by the model
// that answered: a refusal is re-run on a fallback model, priced at its own rates.
const claudePrices = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
};
const geminiPrices = { input: 1.5, output: 7.5, cacheRead: 0.075 };

export default defineConfig({
  name: 'Built-in AI vs in-page models',
  browsers,
  backends: [
    // Built-in models (Chrome).
    backend.promptApi({ id: 'gemini-nano', browsers: ['chrome'], repeats: builtinRepeats }),
    backend.promptApi({ id: 'gemini-nano-greedy', generation: { samplingMode: 'most-predictable' }, browsers: ['chrome'], repeats: builtinRepeats }),
    backend.promptApi({ id: 'gemma4-builtin', browsers: ['chrome-gemma4'], repeats: builtinRepeats }),
    // Greedy sampling: the Prompt API only uses MTP with it, so this pair isolates MTP.
    backend.promptApi({ id: 'gemma4-greedy', generation: { samplingMode: 'most-predictable' }, browsers: ['chrome-gemma4', 'chrome-gemma4-mtp'], repeats: builtinRepeats }),
    backend.summarizer({ id: 'gemma4-summarizer', browsers: ['chrome-gemma4', 'chrome-gemma4-mtp'], repeats: builtinRepeats }),
    backend.summarizer({ id: 'chrome-summarizer', browsers: ['chrome'], repeats: builtinRepeats }),
    backend.translator({ id: 'chrome-translator', browsers: ['chrome'] }),

    // Built-in models (Edge). Named after the browser, not a model: the runner reads the actual
    // model (e.g. Aion-1.1-Instruct) from Edge's profile manifest so silent swaps stay visible.
    backend.promptApi({ id: 'edge-builtin', browsers: ['edge'], repeats: builtinRepeats }),
    backend.summarizer({ id: 'edge-summarizer', browsers: ['edge'], repeats: builtinRepeats }),
    backend.translator({ id: 'edge-translator', browsers: ['edge'] }),

    // The Decisions API: single-pass scoring of the triage questions and of sentiment labels.
    // `language-model` requires Chrome's CPU backend (Chrome 160) but runs on the GPU in Edge Dev 161.
    backend.decisionModel({ backend: 'embedding-gemma-v1', browsers: ['chrome'] }),
    backend.decisionModel({ backend: 'language-model', browsers: ['chrome-cpu', 'edge'] }),

    // Open-weight models in the page (WebLLM on WebGPU). Reasoning (<think>) is off for Qwen3/3.5.
    backend.webllm('gemma-4-E2B-it-q4f16_1-MLC', { id: 'gemma4-e2b-webllm', generation, browsers: ['chrome'] }),
    backend.webllm('Qwen3.5-2B-q4f16_1-MLC', { id: 'qwen3.5-2b-webllm', generation, browsers: ['chrome'] }),

    // Transformers.js, each with the same weights and dtype run natively in Node as a reference,
    // so the report shows whether the browser build keeps the model's quality.
    // LFM3 1.7B splits its weights into an external .onnx_data file (1.09 GB), so it loads in
    // the browser where the older monolithic Qwen3-1.7B-ONNX q4f16 (1.43 GB) hit std::bad_alloc.
    ...withNativeReference(
      backend.transformers('onnx-community/LFM3-1.7B-ONNX', { id: 'lfm3-1.7b-tjs-webgpu', device: 'webgpu', dtype: 'q4f16', generation, browsers: ['chrome'] }),
      { id: 'lfm3-1.7b-native' },
    ),
    // Qwen3.5 0.8B (q4, 551 MB external .onnx_data): runs on WebGPU and natively in Node; Wasm is
    // included to record ONNX Runtime Web's missing GatherBlockQuantized(1) kernel on CPU/Wasm.
    ...withNativeReference(
      backend.transformers('onnx-community/Qwen3.5-0.8B-Text-ONNX', { id: 'qwen3.5-0.8b-tjs-webgpu', device: 'webgpu', dtype: 'q4', generation, browsers: ['chrome'] }),
      { id: 'qwen3.5-0.8b-native' },
    ),
    backend.transformers('onnx-community/Qwen3.5-0.8B-Text-ONNX', {
      id: 'qwen3.5-0.8b-tjs-wasm',
      device: 'wasm',
      dtype: 'q4',
      generation,
      browsers: ['chrome'],
      reference: 'qwen3.5-0.8b-native',
    }),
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

    // Cloud models, only with WAE_CLOUD: they are paid API calls. Low effort: these tasks
    // need little reasoning.
    ...(wantCloud('claude') ? [backend.claude('claude-opus-5-5', { effort: 'low', prices: claudePrices })] : []),
    ...(wantCloud('gemini') ? [backend.gemini('gemini-helium', { effort: 'low', prices: geminiPrices })] : []),
  ],
  suites: [...allSuites, triage].map((s) => ({ ...s, limit: process.env.WAE_LIMIT ? Number(process.env.WAE_LIMIT) : undefined })),
  // WAE_OUT_DIR: where run files go (scripts/run-mac-benchmarks.sh points it at the report folder).
  run: { timeoutMs: 180_000, retries: 1, warmup: 1, ...(process.env.WAE_OUT_DIR ? { outDir: process.env.WAE_OUT_DIR } : {}) },
});
