import type { BackendSpec, Device, GenerationOptions } from '../core/index.js';

/**
 * Typed shortcuts for backend specs, so a config reads like the list of models
 * it compares instead of a list of `kind` strings.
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
  /** Run natively in Node (ONNX Runtime for Node) instead of in the browsers. */
  runtime?: 'browser' | 'node';
}

export interface WebLLMOptions extends CommonBackendOptions {
  /** Passed to WebLLM, e.g. `{ chatOpts: { context_window_size: 4096 } }`. */
  options?: Record<string, unknown>;
  /** Let reasoning models think before answering (Qwen3 etc.). Default false. */
  thinking?: boolean;
}

function commonFields(opts: CommonBackendOptions): Partial<BackendSpec> {
  return {
    ...(opts.generation ? { generation: opts.generation } : {}),
    ...(opts.browsers ? { browsers: opts.browsers } : {}),
    ...(opts.reference ? { reference: opts.reference } : {}),
    ...(opts.repeats !== undefined ? { repeats: opts.repeats } : {}),
  };
}

function builtIn(kind: BackendSpec['kind'], defaultId: string, opts: BuiltInOptions = {}): BackendSpec {
  const options = { ...opts.options, ...(opts.create ? { create: opts.create } : {}) };
  return {
    id: opts.id ?? defaultId,
    kind,
    ...(Object.keys(options).length ? { options } : {}),
    ...commonFields(opts),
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

  /** WebLLM (MLC) on WebGPU, e.g. `webllm('gemma-4-E2B-it-q4f16_1-MLC')`. */
  webllm(model: string, opts: WebLLMOptions = {}): BackendSpec {
    const options = { ...opts.options, ...(opts.thinking !== undefined ? { thinking: opts.thinking } : {}) };
    return {
      id: opts.id ?? `${shortModel(model)}-webllm`,
      kind: 'webllm',
      model,
      ...(Object.keys(options).length ? { options } : {}),
      ...commonFields(opts),
    };
  },

  /** Transformers.js, e.g. `transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm' })`. */
  transformers(model: string, opts: TransformersOptions = {}): BackendSpec {
    const native = opts.runtime === 'node';
    const device = opts.device ?? (native ? 'cpu' : 'webgpu');
    const options = {
      ...(opts.thinking !== undefined ? { thinking: opts.thinking } : {}),
      ...(opts.pipeline ? { pipeline: opts.pipeline } : {}),
      ...(opts.pipelineOptions ? { pipelineOptions: opts.pipelineOptions } : {}),
    };
    return {
      id: opts.id ?? `${shortModel(model)}-${native ? 'native' : device}`,
      kind: 'transformers',
      model,
      device,
      dtype: opts.dtype ?? 'q4',
      ...(native ? { runtime: 'node' as const } : {}),
      ...(Object.keys(options).length ? { options } : {}),
      ...commonFields(opts),
    };
  },

  /** Deterministic fake backend for tests and dry runs. */
  mock: (opts: CommonBackendOptions & { options?: Record<string, unknown>; runtime?: 'browser' | 'node' } = {}): BackendSpec => ({
    id: opts.id ?? (opts.runtime === 'node' ? 'mock-native' : 'mock'),
    kind: 'mock',
    ...(opts.options ? { options: opts.options } : {}),
    ...(opts.runtime === 'node' ? { runtime: 'node' as const } : {}),
    ...commonFields(opts),
  }),
};

/**
 * Pair a browser backend with a native Node run of the same model and dtype, and
 * point the browser backend at it as its reference. Reports then show how far
 * the browser build is from the native one ("Browser vs reference").
 *
 * Works for Transformers.js (native: ONNX Runtime for Node on the CPU) and the
 * mock backend. Returns `[browserSpec, nativeSpec]`; spread it into `backends`.
 */
export function withNativeReference(
  spec: BackendSpec,
  native: { id?: string; device?: Device; repeats?: number } = {},
): [BackendSpec, BackendSpec] {
  if (spec.kind !== 'transformers' && spec.kind !== 'mock') {
    throw new Error(`withNativeReference: ${spec.kind} has no native runtime (supported: transformers, mock)`);
  }
  const id = native.id ?? `${spec.id.replace(/-(webgpu|wasm|webnn)$/, '')}-native`;
  const { browsers: _browsers, reference: _reference, repeats: _repeats, ...rest } = spec;
  // A device override in pipelineOptions (e.g. 'wasm') is for the browser; the native twin uses its own device.
  const { device: _device, ...pipelineOptions } = (spec.options?.pipelineOptions ?? {}) as Record<string, unknown>;
  const options = spec.options?.pipelineOptions ? { ...spec.options, pipelineOptions } : spec.options;
  const reference: BackendSpec = {
    ...rest,
    ...(options ? { options } : {}),
    id,
    runtime: 'node',
    ...(spec.kind === 'transformers' ? { device: native.device ?? 'cpu' } : {}),
    ...(native.repeats !== undefined ? { repeats: native.repeats } : {}),
  };
  return [{ ...spec, reference: id }, reference];
}
