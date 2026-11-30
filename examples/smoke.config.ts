import { backend, defineConfig, withNativeReference } from 'web-ai-evals';
import { extraction, sentiment } from 'web-ai-evals/suites';

/**
 * Smoke test: the deterministic mock backend in Playwright's bundled Chromium,
 * headless, plus the same mock run natively as its reference. Runs anywhere
 * (CI included) and exercises the whole pipeline.
 */
export default defineConfig({
  name: 'smoke',
  browsers: [{ id: 'chromium', channel: 'chromium', headless: true, proxy: false }],
  backends: [
    ...withNativeReference(backend.mock({ options: { delayMs: 1 } })),
    backend.mock({ id: 'mock-unavailable', options: { unavailable: true } }),
  ],
  suites: [{ ...sentiment, limit: 12 }, { ...extraction, limit: 5 }],
  run: { outDir: '../results/smoke', timeoutMs: 10_000, retries: 0 },
});
