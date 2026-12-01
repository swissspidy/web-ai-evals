import { backend, defineConfig, withNativeReference } from 'web-ai-evals';
import { sentiment, translation } from 'web-ai-evals/suites';

/**
 * Browser vs native: the same Transformers.js model and dtype in the page (ONNX
 * Runtime Web, Wasm) and natively in Node (ONNX Runtime for Node, CPU). The
 * report's "Browser vs reference" table shows whether the browser build gives
 * the same answers. Needs no GPU and no Chrome install:
 *
 *   NODE_USE_ENV_PROXY=1 pnpm wae run --config examples/parity.config.ts
 *
 * (NODE_USE_ENV_PROXY only matters behind an HTTPS proxy: it lets the native
 * side download the model through it.)
 */
export default defineConfig({
  name: 'Browser vs native: Qwen3 0.6B',
  browsers: [{ id: 'chromium', channel: 'chromium', headless: true }],
  backends: [
    ...withNativeReference(
      backend.transformers('onnx-community/Qwen3-0.6B-ONNX', {
        device: 'wasm',
        dtype: 'q4',
        generation: { maxTokens: 64, temperature: 0 },
      }),
    ),
  ],
  suites: [
    { ...sentiment, limit: 20 },
    { ...translation, limit: 10 },
  ],
  run: { outDir: '../results/parity', retries: 0 },
});
