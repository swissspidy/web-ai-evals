import type { BackendKind } from '../core/index.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { mockAdapter } from '../backends/mock.js';
import { cloudAdapter } from './cloud.js';
import { createTransformersBackend, TRANSFORMERS_TASKS } from '../backends/transformers.js';
import { errorMessage, type BackendAdapter } from '../backends/types.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function importTransformers(): Promise<any> {
  return import('@huggingface/transformers');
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
    return { availability: cacheDir && existsSync(path.join(cacheDir, spec.model)) ? 'available' : 'downloadable' };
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
