import { componentValues, createTransformersBackend, describeComponents, effectiveTransformersOptions, TRANSFORMERS_TASKS } from '../../backends/transformers.js';
import type { BackendAdapter } from './types.js';

/**
 * Transformers.js (ONNX Runtime Web) on WebGPU or Wasm.
 * https://huggingface.co/docs/transformers.js
 * The pipeline logic is shared with the native runtime (backends/transformers.ts).
 */
const loadTransformers = async () => {
  const t = await import('@huggingface/transformers');
  // Serve ONNX Runtime's Wasm from the runner's origin instead of a CDN, when present.
  const local = new URL('./ort/', document.baseURI).href;
  const probe = await fetch(`${local}ort-wasm-simd-threaded.asyncify.wasm`, { method: 'HEAD' }).catch(() => null);
  const wasm = t.env.backends.onnx.wasm;
  if (probe?.ok && wasm) {
    wasm.wasmPaths = {
      mjs: `${local}ort-wasm-simd-threaded.asyncify.mjs`,
      wasm: `${local}ort-wasm-simd-threaded.asyncify.wasm`,
    };
  }
  return t;
};

const CACHE_NAME = 'transformers-cache';

async function isCached(model: string, dtype: string | Record<string, string>): Promise<boolean> {
  try {
    if (!(await caches.has(CACHE_NAME))) return false;
    const cache = await caches.open(CACHE_NAME);
    const keys = await cache.keys();
    const suffix = typeof dtype === 'string' && dtype !== 'fp32' ? `_${dtype}.onnx` : '.onnx';
    return keys.some((req) => {
      const p = new URL(req.url).pathname;
      return req.url.includes(`/${model}/`) && (p.endsWith(suffix) || p.endsWith(`${suffix}_data`));
    });
  } catch {
    return false;
  }
}

export const transformersAdapter: BackendAdapter = {
  kind: 'transformers',
  tasks: [...TRANSFORMERS_TASKS],

  async availability(spec) {
    if (!spec.model) return { availability: 'unavailable', reason: 'transformers backend needs a model id' };
    const effective = effectiveTransformersOptions(spec, { device: 'webgpu' });
    const devices = componentValues(effective.device);
    if (devices.includes('webgpu')) {
      if (!('gpu' in navigator)) return { availability: 'unavailable', reason: 'WebGPU is not available (navigator.gpu missing)' };
      const adapter = await navigator.gpu.requestAdapter().catch(() => null);
      if (!adapter) return { availability: 'unavailable', reason: 'navigator.gpu.requestAdapter() returned null' };
      if (componentValues(effective.dtype).some((d) => d.includes('f16')) && !adapter.features.has('shader-f16')) {
        return { availability: 'unavailable', reason: `dtype ${describeComponents(effective.dtype)} needs the shader-f16 GPU feature` };
      }
    }
    if (devices.some((d) => d.startsWith('webnn')) && !('ml' in navigator)) return { availability: 'unavailable', reason: 'WebNN is not available' };
    return { availability: (await isCached(spec.model, effective.dtype)) ? 'available' : 'downloadable' };
  },

  async load(spec, _task, ctx) {
    try {
      return await createTransformersBackend(await loadTransformers(), spec, ctx, { device: 'webgpu' });
    } catch (err) {
      // A single model file over 2 GB can't be held in one browser buffer (it works natively).
      if (err instanceof RangeError && /ArrayBuffer/.test(err.message)) {
        throw new RangeError(`${err.message} A model file is too large to load in the browser (2 GB limit); choose a smaller dtype, e.g. q4f16.`);
      }
      throw err;
    }
  },
};
