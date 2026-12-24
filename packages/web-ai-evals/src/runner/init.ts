import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The starter config written by `web-ai-evals init`. */
export const STARTER_CONFIG = `import { backend, defineConfig, withNativeReference } from 'web-ai-evals';
import { sentiment, summarization } from 'web-ai-evals/suites';

/**
 * Starter config: Chrome's built-in model (Gemini Nano) and Summarizer on two
 * example suites.
 *
 *   npx web-ai-evals doctor   # what can this machine run?
 *   npx web-ai-evals run      # writes results/<runId>.json and .html
 *
 * Docs: https://github.com/swissspidy/web-ai-evals#readme
 */
export default defineConfig({
  name: 'my-evals',
  // Chrome Stable. Add 'chrome-beta' or 'chrome-canary' to see what's coming,
  // or { id: 'chrome', channel: 'chrome', presets: ['force-cpu'] } without a GPU.
  browsers: ['chrome'],
  backends: [
    backend.promptApi(), // Gemini Nano via the Prompt API
    backend.summarizer(), // Chrome's Summarizer API (runs on the summarization suite only)

    // An open-weight model in the page, checked against the same model run
    // natively. Needs \`npm install -D @huggingface/transformers\`:
    // ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),
  ],
  suites: [
    { ...sentiment, limit: 20 },
    { ...summarization, limit: 6 },
    // Your own data: a JSONL file, or examples inline.
    // {
    //   id: 'my-suite',
    //   dataset: [{ id: '1', input: 'I love it', expected: 'positive' }],
    //   task: { type: 'classify', labels: ['positive', 'negative'] },
    //   scorers: [classification()], // from 'web-ai-evals/scorers'
    // },
  ],
});
`;

/**
 * File name for a new config: `.ts` when the project is an ES module package,
 * otherwise `.mts`, which Node always loads as an ES module.
 */
export function defaultConfigName(dir = process.cwd()): string {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    const pkg = path.join(d, 'package.json');
    if (existsSync(pkg)) {
      try {
        return (JSON.parse(readFileSync(pkg, 'utf8')) as { type?: string }).type === 'module' ? 'evals.config.ts' : 'evals.config.mts';
      } catch {
        return 'evals.config.mts';
      }
    }
    if (path.dirname(d) === d) return 'evals.config.mts';
  }
}

/** Write a starter config into `dir` (evals.config.ts or .mts, see defaultConfigName). Never overwrites. */
export async function initProject(dir = process.cwd(), file = defaultConfigName(dir)): Promise<string> {
  const target = path.resolve(dir, file);
  try {
    await writeFile(target, STARTER_CONFIG, { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${path.relative(process.cwd(), target) || target} already exists`);
    throw err;
  }
  return target;
}
