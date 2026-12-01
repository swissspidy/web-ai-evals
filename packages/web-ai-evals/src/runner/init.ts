import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** What `web-ai-evals init` asks for. */
export interface InitChoices {
  /** Built-in AI APIs to evaluate. */
  builtIn: Array<'prompt-api' | 'summarizer' | 'translator' | 'decisions'>;
  /** An open-weight model in the page (with a native reference for Transformers.js). */
  openWeight: 'none' | 'transformers-wasm' | 'webllm';
  /** Chrome channels to run. */
  channels: Array<'chrome' | 'chrome-beta' | 'chrome-canary'>;
  /** No usable GPU: run Gemini Nano on Chrome's CPU backend. */
  forceCpu: boolean;
  /** Bundled example suites. */
  suites: Array<'sentiment' | 'summarization' | 'extraction' | 'translation' | 'triage'>;
}

/** The choices behind the default starter config. */
export const DEFAULT_INIT_CHOICES: InitChoices = {
  builtIn: ['prompt-api', 'summarizer'],
  openWeight: 'none',
  channels: ['chrome'],
  forceCpu: false,
  suites: ['sentiment', 'summarization'],
};

const SUITE_LIMITS: Record<InitChoices['suites'][number], number> = { sentiment: 20, summarization: 6, extraction: 10, translation: 10, triage: 20 };

const BUILT_IN_LINES: Record<InitChoices['builtIn'][number], string> = {
  'prompt-api': 'backend.promptApi(), // Gemini Nano via the Prompt API',
  summarizer: "backend.summarizer(), // Chrome's Summarizer API (runs on the summarization suite only)",
  translator: "backend.translator(), // Chrome's Translator API (runs on the translation suite only)",
  decisions: 'backend.decisionModel(), // the Decisions API, EmbeddingGemma backend (classify and decide suites)',
};

/** Wrap text into lines of at most `width` characters. */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

/** Render a config file for the given choices. */
export function renderInitConfig(choices: InitChoices): string {
  const presets = [...(choices.forceCpu ? ['force-cpu'] : []), ...(choices.builtIn.includes('decisions') ? ['decisions'] : [])];
  const browsers = presets.length
    ? `[\n${choices.channels.map((c) => `    { id: '${c}', channel: '${c}', presets: [${presets.map((p) => `'${p}'`).join(', ')}] },`).join('\n')}\n  ]`
    : `[${choices.channels.map((c) => `'${c}'`).join(', ')}]`;
  const browserComment = presets.length
    ? [
        ...(choices.forceCpu ? ["  // 'force-cpu' runs Gemini Nano on Chrome's CPU backend (no usable GPU here)."] : []),
        ...(choices.builtIn.includes('decisions') ? ["  // 'decisions' turns on the Decisions API (chrome://flags/#decisions-api)."] : []),
      ]
    : [`  // ${choices.channels.length === 1 && choices.channels[0] === 'chrome' ? "Chrome Stable. Add 'chrome-beta' or 'chrome-canary' to see what's coming." : 'Several channels: `web-ai-evals diff run.json --browsers chrome:chrome-canary` compares them.'}`];

  const backends = choices.builtIn.map((b) => `    ${BUILT_IN_LINES[b]}`);
  const openWeight =
    choices.openWeight === 'transformers-wasm'
      ? [
          '',
          '    // Qwen3 0.6B in the page (Transformers.js on Wasm), checked against the same',
          '    // weights run natively in Node. Needs `npm install -D @huggingface/transformers`.',
          "    ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),",
        ]
      : choices.openWeight === 'webllm'
        ? ['', '    // Qwen3 1.7B in the page on WebLLM (needs WebGPU). Needs `npm install -D @mlc-ai/web-llm`.', "    backend.webllm('Qwen3-1.7B-q4f16_1-MLC'),"]
        : [
            '',
            '    // An open-weight model in the page, checked against the same model run',
            '    // natively. Needs `npm install -D @huggingface/transformers`:',
            "    // ...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX', { device: 'wasm', dtype: 'q4' })),",
          ];
  const imports = ['backend', 'defineConfig', 'withNativeReference'];
  const what = [
    choices.builtIn.includes('prompt-api') ? "Chrome's built-in model (Gemini Nano)" : undefined,
    choices.builtIn.filter((b) => b !== 'prompt-api').length ? 'built-in task APIs' : undefined,
    choices.openWeight !== 'none' ? 'an open-weight model in the page' : undefined,
  ].filter(Boolean);
  const n = choices.suites.length;
  const summary = `${what.length ? what.join(', ').replace(/, ([^,]*)$/, ' and $1') : 'Backends'} on ${n === 1 ? 'one example suite' : `${['', '', 'two', 'three', 'four', 'five'][n] ?? n} example suites`}`;

  return `import { ${imports.join(', ')} } from 'web-ai-evals';
import { ${choices.suites.join(', ')} } from 'web-ai-evals/suites';

/**
 * ${wrap(`Starter config: ${summary}.`, 76).join('\n * ')}
 *
 *   npx web-ai-evals doctor   # what can this machine run?
 *   npx web-ai-evals run      # writes results/<runId>.json and .html
 *
 * Docs: https://github.com/swissspidy/web-ai-evals#readme
 */
export default defineConfig({
  name: 'my-evals',
${browserComment.join('\n')}
  browsers: ${browsers},
  backends: [
${[...backends, ...openWeight].join('\n')}
  ],
  suites: [
${choices.suites.map((s) => `    { ...${s}, limit: ${SUITE_LIMITS[s]} },`).join('\n')}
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
}

/** The config `web-ai-evals init` writes by default. Kept small: one built-in model, two suites. */
export const STARTER_CONFIG = renderInitConfig(DEFAULT_INIT_CHOICES);

/** Minimal question/answer interface, so the prompts can be tested without a terminal. */
export interface InitPrompter {
  ask(question: string): Promise<string>;
}

/** Parse "1,3" / "1 3" / "" (default) into option values. Unknown numbers are ignored. */
function pick<T>(answer: string, options: readonly T[], defaults: readonly T[]): T[] {
  const nums = answer.split(/[\s,]+/).filter(Boolean).map(Number);
  if (!nums.length) return [...defaults];
  const chosen = [...new Set(nums)].filter((n) => n >= 1 && n <= options.length).map((n) => options[n - 1]);
  return chosen.length ? chosen : [...defaults];
}

function menu(title: string, options: ReadonlyArray<readonly [string, string]>, defaults: readonly string[], multi: boolean): string {
  const lines = options.map(([value, label], i) => `  ${i + 1}) ${label}${defaults.includes(value) ? ' *' : ''}`);
  return `${title}\n${lines.join('\n')}\n${multi ? 'Numbers, separated by commas' : 'A number'} (Enter for *): `;
}

/** Ask the init questions. Enter on every question gives DEFAULT_INIT_CHOICES. */
export async function promptInitChoices(io: InitPrompter): Promise<InitChoices> {
  const d = DEFAULT_INIT_CHOICES;
  const builtInOptions = [
    ['prompt-api', 'Prompt API (Gemini Nano)'],
    ['summarizer', 'Summarizer API'],
    ['translator', 'Translator API'],
    ['decisions', 'Decisions API (DecisionModel)'],
  ] as const;
  const builtIn = pick(await io.ask(menu('Which built-in AI APIs?', builtInOptions, d.builtIn, true)), builtInOptions.map((o) => o[0]), d.builtIn);

  const openOptions = [
    ['none', 'None for now'],
    ['transformers-wasm', 'Qwen3 0.6B on Transformers.js (Wasm), with a native reference: no GPU needed'],
    ['webllm', 'Qwen3 1.7B on WebLLM (needs WebGPU)'],
  ] as const;
  const [openWeight] = pick(await io.ask(menu('Compare with an open-weight model in the page?', openOptions, [d.openWeight], false)), openOptions.map((o) => o[0]), [d.openWeight]);

  const suiteOptions = [
    ['sentiment', 'sentiment (classify)'],
    ['summarization', 'summarization'],
    ['extraction', 'extraction (JSON)'],
    ['translation', 'translation'],
    ['triage', 'triage (decide: several questions per ticket)'],
  ] as const;
  const suiteDefaults = [...d.suites, ...(builtIn.includes('translator') ? (['translation'] as const) : []), ...(builtIn.includes('decisions') ? (['triage'] as const) : [])];
  const suites = pick(await io.ask(menu('Which example suites?', suiteOptions, suiteDefaults, true)), suiteOptions.map((o) => o[0]), suiteDefaults);

  const channelOptions = [
    ['chrome', 'Chrome Stable'],
    ['chrome-beta', 'Chrome Beta'],
    ['chrome-canary', 'Chrome Canary'],
  ] as const;
  const channels = pick(await io.ask(menu('Which Chrome channels?', channelOptions, d.channels, true)), channelOptions.map((o) => o[0]), d.channels);

  const gpu = (await io.ask('Does this machine have a GPU with 4 GB+ of VRAM (or Apple silicon)? [Y/n]: ')).trim().toLowerCase();
  const forceCpu = gpu === 'n' || gpu === 'no';

  return { builtIn, openWeight: openWeight ?? d.openWeight, channels, forceCpu, suites };
}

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
export async function initProject(dir = process.cwd(), file = defaultConfigName(dir), choices: InitChoices = DEFAULT_INIT_CHOICES): Promise<string> {
  const target = path.resolve(dir, file);
  try {
    await writeFile(target, renderInitConfig(choices), { flag: 'wx' });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`${path.relative(process.cwd(), target) || target} already exists`);
    throw err;
  }
  return target;
}
