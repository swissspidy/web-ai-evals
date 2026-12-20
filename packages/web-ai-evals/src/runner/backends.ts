import type { BackendSpec, Device, GenerationOptions } from '../core/index.js';
import type { CloudOptions, CloudProvider } from './cloud.js';

/**
 * Typed shortcuts for backend specs, so a config reads like the list of models
 * it compares instead of a list of `kind` strings:
 *
 *   backends: [
 *     backend.promptApi(),
 *     backend.summarizer(),
 *     ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),
 *   ]
 *
 * Each returns a plain BackendSpec; spell one out by hand when you need to.
 */

/** Options every backend takes. */
export interface CommonBackendOptions {
  /** Label in reports. Defaults are derived from the kind or the model. */
  id?: string;
  /** Only run in these browser ids. */
  browsers?: string[];
  generation?: GenerationOptions;
  /** Compare against this backend id in the parity section of reports. */
  reference?: string;
  /** Override `run.repeats` for this backend (e.g. 3 for stochastic models, 1 for deterministic ones). */
  repeats?: number;
}

/** Built-in AI APIs: the options go to `create()`. */
export interface BuiltInOptions extends CommonBackendOptions {
  /** Passed to `LanguageModel.create()` / `Summarizer.create()` etc. */
  create?: Record<string, unknown>;
  /** Any other adapter options. */
  options?: Record<string, unknown>;
}

export interface TransformersOptions extends CommonBackendOptions {
  /** 'webgpu' (default in the browser), 'wasm', 'webnn'; 'cpu' natively. */
  device?: Device;
  /** Quantization, e.g. 'q4', 'q4f16', 'fp32'. Default 'q4'. */
  dtype?: string;
  /** Transformers.js pipeline. Default 'text-generation'. */
  pipeline?: 'text-generation' | 'summarization' | 'translation' | 'text2text-generation' | 'zero-shot-classification';
  /** Extra options for `pipeline()`. */
  pipelineOptions?: Record<string, unknown>;
  /** Let reasoning models think before answering (Qwen3 etc.). Default false. */
  thinking?: boolean;
  /** Run natively in Node or Bun (ONNX Runtime for Node) instead of in the browsers. */
  runtime?: 'browser' | 'node' | 'bun';
}

export interface WebLLMOptions extends CommonBackendOptions {
  /** Passed to WebLLM, e.g. `{ chatOpts: { context_window_size: 4096 } }`. */
  options?: Record<string, unknown>;
  /** Let reasoning models think before answering (Qwen3 etc.). Default false. */
  thinking?: boolean;
}

function builtIn(kind: BackendSpec['kind'], defaultId: string, opts: BuiltInOptions = {}): BackendSpec {
  const options = { ...opts.options, ...(opts.create ? { create: opts.create } : {}) };
  return {
    id: opts.id ?? defaultId,
    kind,
    ...(Object.keys(options).length ? { options } : {}),
    ...(opts.generation ? { generation: opts.generation } : {}),
    ...(opts.browsers ? { browsers: opts.browsers } : {}),
    ...(opts.reference ? { reference: opts.reference } : {}),
    ...(opts.repeats !== undefined ? { repeats: opts.repeats } : {}),
  };
}

/** Short model name for ids: the last path segment, without -ONNX / -MLC suffixes. */
function shortModel(model: string): string {
  return model.split('/').at(-1)!.replace(/-(ONNX|MLC)(-GQA)?$/i, '');
}

export const backend = {
  /** Chrome's Prompt API (Gemini Nano, or Gemma 4 with the `gemma4` preset) or Edge's (Aion Instruct). */
  promptApi: (opts?: BuiltInOptions) => builtIn('prompt-api', 'prompt-api', opts),
  /** Chrome's Summarizer API. Takes `create: { type, length, format }`. */
  summarizer: (opts?: BuiltInOptions) => builtIn('summarizer', 'summarizer', opts),
  /** Chrome's Writer API (needs the `writing-apis` preset). */
  writer: (opts?: BuiltInOptions) => builtIn('writer', 'writer', opts),
  /** Chrome's Rewriter API (needs the `writing-apis` preset). */
  rewriter: (opts?: BuiltInOptions) => builtIn('rewriter', 'rewriter', opts),
  /** Chrome's Translator API. */
  translator: (opts?: BuiltInOptions) => builtIn('translator', 'translator', opts),
  /**
   * The Decisions API (`DecisionModel`; needs the `decisions` preset in Chrome 158). Serves
   * `decide` and `classify` tasks. `backend` picks the DevTrial backend:
   * 'embedding-gemma-v1' (the default) or 'language-model' (Gemini Nano / the Prompt API's model).
   */
  decisionModel: (opts: BuiltInOptions & { backend?: 'embedding-gemma-v1' | 'language-model' | (string & {}); inputLanguages?: string[] } = {}) => {
    const spec = builtIn('decision', opts.backend ? `decisions-${opts.backend}` : 'decisions', opts);
    const extra = { ...(opts.backend ? { backend: opts.backend } : {}), ...(opts.inputLanguages ? { inputLanguages: opts.inputLanguages } : {}) };
    return Object.keys(extra).length ? { ...spec, options: { ...spec.options, ...extra } } : spec;
  },
  /** The Classifier API polyfill from the WebAI Studio extension. */
  classifier: (opts?: BuiltInOptions) => builtIn('classifier', 'classifier', opts),

  /** WebLLM (MLC) on WebGPU, e.g. `webllm('gemma-4-E2B-it-q4f16_1-MLC')`. */
  webllm(model: string, opts: WebLLMOptions = {}): BackendSpec {
    const options = { ...opts.options, ...(opts.thinking !== undefined ? { thinking: opts.thinking } : {}) };
    return {
      id: opts.id ?? `${shortModel(model)}-webllm`,
      kind: 'webllm',
      model,
      ...(Object.keys(options).length ? { options } : {}),
      ...(opts.generation ? { generation: opts.generation } : {}),
      ...(opts.browsers ? { browsers: opts.browsers } : {}),
      ...(opts.reference ? { reference: opts.reference } : {}),
      ...(opts.repeats !== undefined ? { repeats: opts.repeats } : {}),
    };
  },

  /** Transformers.js, e.g. `transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm' })`. */
  transformers(model: string, opts: TransformersOptions = {}): BackendSpec {
    const native = opts.runtime === 'node' || opts.runtime === 'bun';
    const device = opts.device ?? (native ? 'cpu' : 'webgpu');
    const options = {
      ...(opts.thinking !== undefined ? { thinking: opts.thinking } : {}),
      ...(opts.pipeline ? { pipeline: opts.pipeline } : {}),
      ...(opts.pipelineOptions ? { pipelineOptions: opts.pipelineOptions } : {}),
    };
    return {
      id: opts.id ?? `${shortModel(model)}-${opts.runtime === 'bun' ? 'bun' : native ? 'native' : device}`,
      kind: 'transformers',
      model,
      device,
      dtype: opts.dtype ?? 'q4',
      ...(native ? { runtime: opts.runtime } : {}),
      ...(Object.keys(options).length ? { options } : {}),
      ...(opts.generation ? { generation: opts.generation } : {}),
      ...(opts.browsers ? { browsers: opts.browsers } : {}),
      ...(opts.reference ? { reference: opts.reference } : {}),
      ...(opts.repeats !== undefined ? { repeats: opts.repeats } : {}),
    };
  },

  /**
   * Claude through the Anthropic API, e.g. `claude('claude-opus-5-5', { effort: 'low' })`.
   * Needs `@anthropic-ai/sdk` and credentials (ANTHROPIC_API_KEY or `ant auth login`).
   */
  claude: (model: string, opts: CloudBackendOptions = {}) => cloud('anthropic', model, opts),

  /** A Gemini model through the Gemini API, e.g. `gemini('gemini-helium')`. Key in GEMINI_API_KEY. */
  gemini: (model: string, opts: CloudBackendOptions = {}) => cloud('gemini', model, opts),

  /**
   * Any OpenAI-compatible Chat Completions API: OpenAI by default (key in OPENAI_API_KEY),
   * or another provider or a local server with `baseUrl` (and `apiKeyEnv`).
   */
  openai: (model: string, opts: CloudBackendOptions = {}) => cloud('openai', model, opts),

  /** Deterministic fake backend for tests and dry runs. */
  mock: (opts: CommonBackendOptions & { options?: Record<string, unknown>; runtime?: 'browser' | 'node' | 'bun' } = {}): BackendSpec => ({
    id: opts.id ?? (opts.runtime === 'node' ? 'mock-native' : opts.runtime === 'bun' ? 'mock-bun' : 'mock'),
    kind: 'mock',
    ...(opts.options ? { options: opts.options } : {}),
    ...(opts.generation ? { generation: opts.generation } : {}),
    ...(opts.runtime === 'node' || opts.runtime === 'bun' ? { runtime: opts.runtime } : {}),
    ...(opts.browsers ? { browsers: opts.browsers } : {}),
    ...(opts.reference ? { reference: opts.reference } : {}),
    ...(opts.repeats !== undefined ? { repeats: opts.repeats } : {}),
  }),
};

/** Cloud model options; see CloudOptions. Keys come from environment variables, never from here. */
export type CloudBackendOptions = Omit<CommonBackendOptions, 'browsers'> & Omit<CloudOptions, 'provider'>;

/** A cloud backend: runs once per run, as the browser id "cloud". */
function cloud(provider: CloudProvider, model: string, opts: CloudBackendOptions): BackendSpec {
  const { id, generation, reference, repeats, ...options } = opts;
  return {
    id: id ?? `${shortModel(model)}${provider === 'anthropic' || provider === 'gemini' ? '' : `-${provider}`}`,
    kind: 'cloud',
    model,
    runtime: 'cloud',
    options: { provider, ...options },
    ...(generation ? { generation } : {}),
    ...(reference ? { reference } : {}),
    ...(repeats !== undefined ? { repeats } : {}),
  };
}

/**
 * Pair a browser backend with a native run of the same model and dtype, and
 * point the browser backend at it as its reference. Reports then show how far
 * the browser build is from the native one ("Browser vs reference").
 *
 * Works for Transformers.js (native: ONNX Runtime for Node on the CPU) and the
 * mock backend. The reference runs in Node by default; pass `runtime: 'bun'`
 * to run it in Bun. Returns `[browserSpec, nativeSpec]`; spread it into `backends`.
 */
export function withNativeReference(
  spec: BackendSpec,
  native: { id?: string; device?: Device; runtime?: 'node' | 'bun'; repeats?: number } = {},
): [BackendSpec, BackendSpec] {
  if (spec.kind !== 'transformers' && spec.kind !== 'mock') {
    throw new Error(`withNativeReference: ${spec.kind} has no native runtime (supported: transformers, mock)`);
  }
  const runtime = native.runtime ?? 'node';
  const id = native.id ?? `${spec.id.replace(/-(webgpu|wasm|webnn)$/, '')}-${runtime === 'bun' ? 'bun' : 'native'}`;
  const { browsers: _browsers, reference: _reference, repeats: _repeats, ...rest } = spec;
  // A device override in pipelineOptions (e.g. 'wasm') is for the browser; the native twin uses its own device.
  const { device: _device, ...pipelineOptions } = (spec.options?.pipelineOptions ?? {}) as Record<string, unknown>;
  const options = spec.options?.pipelineOptions ? { ...spec.options, pipelineOptions } : spec.options;
  const reference: BackendSpec = {
    ...rest,
    ...(options ? { options } : {}),
    id,
    runtime,
    ...(spec.kind === 'transformers' ? { device: native.device ?? 'cpu' } : {}),
    ...(native.repeats !== undefined ? { repeats: native.repeats } : {}),
  };
  return [{ ...spec, reference: id }, reference];
}
