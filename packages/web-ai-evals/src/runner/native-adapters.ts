import type { BackendKind } from '../core/index.js';
import { readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mockAdapter } from '../backends/mock.js';
import { cloudAdapter } from './cloud.js';
import { createTransformersBackend, effectiveTransformersOptions, TRANSFORMERS_TASKS } from '../backends/transformers.js';
import { errorMessage, type BackendAdapter } from '../backends/types.js';

/**
 * Persistent cache for native Transformers.js models, outside `node_modules`
 * (pnpm nests `@huggingface/transformers` under peer-dependency versions, so
 * its default `.cache/` inside `node_modules` is lost on routine updates).
 */
export function defaultTransformersCacheDir(): string {
  return process.env.WAE_CACHE_DIR || path.join(os.homedir(), '.cache', 'web-ai-evals', 'transformers');
}

function hasCachedOnnx(modelDir: string, dtype: string | Record<string, string>): boolean {
  const suffix = typeof dtype === 'string' && dtype !== 'fp32' ? `_${dtype}.onnx` : '.onnx';
  for (const dir of [path.join(modelDir, 'onnx'), modelDir]) {
    try {
      if (readdirSync(dir).some((f) => f.endsWith(suffix))) return true;
    } catch {
      /* directory does not exist */
    }
  }
  return false;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function importTransformers(): Promise<any> {
  const t = await import('@huggingface/transformers');
  if (t.env) t.env.cacheDir = defaultTransformersCacheDir();
  return t;
}

/**
 * Transformers.js on ONNX Runtime for Node. Same pipeline code as the in-page
 * adapter, so a native run of the same model and dtype is a reference for what
 * the browser build should produce.
 */
const nativeTransformersAdapter: BackendAdapter = {
  kind: 'transformers',
  tasks: [...TRANSFORMERS_TASKS],
  async availability(spec) {
    if (!spec.model) return { availability: 'unavailable', reason: 'transformers backend needs a model id' };
    let t;
    try {
      t = await importTransformers();
    } catch (err) {
      return {
        availability: 'unavailable',
        reason: `native Transformers.js needs the @huggingface/transformers package in your project (${errorMessage(err).split('\n')[0]})`,
      };
    }
    const cacheDir = t.env?.cacheDir as string | undefined;
    const { dtype } = effectiveTransformersOptions(spec, { device: 'cpu' });
    return { availability: cacheDir && hasCachedOnnx(path.join(cacheDir, spec.model), dtype) ? 'available' : 'downloadable' };
  },
  async load(spec, _task, ctx) {
    return createTransformersBackend(await importTransformers(), spec, ctx, { device: 'cpu' });
  },
};

/** Backends that can run natively, in the native worker. */
export const NATIVE_ADAPTERS: Partial<Record<BackendKind, BackendAdapter>> = {
  transformers: nativeTransformersAdapter,
  mock: mockAdapter,
  cloud: cloudAdapter,
};
