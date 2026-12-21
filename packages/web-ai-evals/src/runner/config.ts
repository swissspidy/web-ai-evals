import type { BackendSpec, Example, TaskDefinition } from '../core/index.js';
import { existsSync } from 'node:fs';
import type { Scorer } from '../scorers/index.js';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** Playwright channels plus the bundled Chromium. */
export type BrowserChannel =
  | 'chrome'
  | 'chrome-beta'
  | 'chrome-dev'
  | 'chrome-canary'
  | 'msedge'
  | 'msedge-beta'
  | 'msedge-dev'
  | 'msedge-canary'
  | 'chromium';

export interface BrowserConfig {
  /** Unique id, used for the profile directory and in reports. Defaults to the channel. */
  id?: string;
  channel: BrowserChannel;
  /** Headful by default: built-in AI is not guaranteed in headless mode. */
  headless?: boolean;
  executablePath?: string;
  /** Extra command-line args. */
  args?: string[];
  /** Added to --enable-features. */
  enableFeatures?: string[];
  /** Added to --disable-features (on top of the harmless defaults we keep from Playwright). */
  disableFeatures?: string[];
  /** Profile directory. Defaults to `<profilesDir>/<id>`. */
  profileDir?: string;
  /** HTTP(S) proxy for the browser. Defaults to $HTTPS_PROXY when set. Use `false` to disable. */
  proxy?: string | false;
  /** Chrome flag presets to apply, see `FLAG_PRESETS` in browsers.ts. */
  presets?: string[];
}

export interface SuiteConfig {
  id: string;
  /**
   * A JSONL dataset: a path relative to the config file, or the examples
   * inline (handy for a first try, or for examples generated in code).
   */
  dataset: string | Example[];
  task: TaskDefinition;
  /** First scorer is the primary quality metric in reports. */
  scorers: Scorer[];
  /** Backend ids to run this suite on. Defaults to every backend that supports the task. */
  backends?: string[];
  /** Only run the first N examples. */
  limit?: number;
  license?: string;
  description?: string;
}

export interface RunOptions {
  /** Per-example timeout. Default 120 s. */
  timeoutMs?: number;
  /** Model load timeout, including download. Default 60 min. */
  loadTimeoutMs?: number;
  /** Retries for errored/timed out examples. Default 1. */
  retries?: number;
  /** Times each example is run (warm). Default 1. */
  repeats?: number;
  /** Extra cold starts to measure per cell, each in a fresh page. Default 0. */
  coldStarts?: number;
  /** Examples to run and discard before measuring (e.g. shader warm-up). Default 0. */
  warmup?: number;
  /** Fixed port for the page runtime. A fixed origin keeps model caches valid. Default 47831. */
  port?: number;
  /** Where profiles live. Default ~/.cache/web-ai-evals/profiles. */
  profilesDir?: string;
  /** Output directory for run files. Default ./results relative to the config. */
  outDir?: string;
  /**
   * Check each Chrome and Edge channel against its latest release (via their
   * public version APIs) and record the result. Default true. `requireLatest`
   * turns it on regardless; WAE_NO_VERSION_CHECK=1 turns both off.
   */
  checkLatest?: boolean;
  /**
   * Skip a browser that is a major version behind its channel's latest
   * release, so stale numbers never get published. Default false.
   */
  requireLatest?: boolean;
}

export interface EvalConfig {
  name?: string;
  /** Browsers to run the backends in. Default: `['chrome']` (Chrome Stable). */
  browsers?: Array<BrowserConfig | BrowserChannel>;
  backends: BackendSpec[];
  suites: SuiteConfig[];
  run?: RunOptions;
  /** Free-form notes copied into the run file. */
  notes?: string[];
}

export interface ResolvedConfig extends EvalConfig {
  /** Marks a config that went through resolveConfig(). */
  resolved: true;
  browsers: Array<BrowserConfig & { id: string }>;
  run: Required<Omit<RunOptions, 'outDir' | 'profilesDir'>> & { outDir: string; profilesDir: string };
  baseDir: string;
}

/** Fixed default port of the page runtime: a stable origin keeps in-page model caches valid. */
export const DEFAULT_PORT = 47831;

/** Default location of the persistent browser profiles. */
export function defaultProfilesDir(): string {
  return path.join(os.homedir(), '.cache', 'web-ai-evals', 'profiles');
}

export function defineConfig(config: EvalConfig): EvalConfig {
  return config;
}

export function resolveConfig(config: EvalConfig, baseDir: string): ResolvedConfig {
  const browsers = (config.browsers ?? ['chrome' as const]).map((b) => {
    const bc = typeof b === 'string' ? { channel: b } : b;
    return { ...bc, id: bc.id ?? bc.channel };
  });
  const ids = new Set<string>();
  for (const b of browsers) {
    if (ids.has(b.id)) throw new Error(`duplicate browser id "${b.id}"`);
    ids.add(b.id);
  }
  const backendIds = new Set<string>();
  for (const b of config.backends) {
    if (backendIds.has(b.id)) throw new Error(`duplicate backend id "${b.id}"`);
    backendIds.add(b.id);
  }
  for (const b of config.backends) {
    if (b.reference !== undefined && !backendIds.has(b.reference)) throw new Error(`backend "${b.id}" references unknown reference backend "${b.reference}"`);
    if (b.reference === b.id) throw new Error(`backend "${b.id}" cannot be its own reference`);
    if ((b.runtime === 'node' || b.runtime === 'bun') && b.kind !== 'transformers' && b.kind !== 'mock') {
      throw new Error(`backend "${b.id}": runtime "${b.runtime}" supports the transformers and mock kinds, not "${b.kind}"`);
    }
    // Checked before anything runs: a spec is saved in the run file, unavailable cells included.
    if (b.options && 'apiKey' in b.options) {
      throw new Error(`backend "${b.id}": put the API key in an environment variable (options.apiKeyEnv names it), not in options: options are saved in the run file`);
    }
    if ((b.kind === 'cloud') !== (b.runtime === 'cloud')) {
      throw new Error(`backend "${b.id}": the cloud kind runs in the "cloud" runtime, and only it does (use backend.claude(), backend.gemini() or backend.openai())`);
    }
    if (b.repeats !== undefined && (!Number.isInteger(b.repeats) || b.repeats < 1)) {
      throw new Error(`backend "${b.id}": repeats must be an integer of at least 1, got ${b.repeats}`);
    }
  }
  for (const s of config.suites) {
    for (const id of s.backends ?? []) if (!backendIds.has(id)) throw new Error(`suite "${s.id}" references unknown backend "${id}"`);
    if (!s.scorers.length) throw new Error(`suite "${s.id}" needs at least one scorer`);
  }
  const r = config.run ?? {};
  return {
    ...config,
    resolved: true,
    browsers,
    baseDir,
    run: {
      timeoutMs: r.timeoutMs ?? 120_000,
      loadTimeoutMs: r.loadTimeoutMs ?? 60 * 60_000,
      retries: r.retries ?? 1,
      repeats: r.repeats ?? 1,
      coldStarts: r.coldStarts ?? 0,
      warmup: r.warmup ?? 0,
      checkLatest: r.checkLatest ?? true,
      requireLatest: r.requireLatest ?? false,
      port: r.port ?? DEFAULT_PORT,
      profilesDir: r.profilesDir ? path.resolve(baseDir, r.profilesDir) : defaultProfilesDir(),
      outDir: path.resolve(baseDir, r.outDir ?? 'results'),
    },
  };
}

/** File names `loadConfig()` looks for when no file is given, in order. */
export const CONFIG_FILES = ['evals.config.ts', 'evals.config.mts', 'evals.config.js', 'evals.config.mjs'];

/** The first config file from CONFIG_FILES in `dir`, if any. */
export function findConfig(dir = process.cwd()): string | undefined {
  return CONFIG_FILES.map((f) => path.join(dir, f)).find((f) => existsSync(f));
}

/**
 * Load an evals config (.ts, .mts, .js, .mjs). Node >= 24 strips TypeScript
 * types natively. Without a file, looks for evals.config.{ts,mts,js,mjs} in the
 * current directory.
 */
export async function loadConfig(file?: string): Promise<ResolvedConfig> {
  const found = file ?? findConfig();
  if (!found) throw new Error(`no config file given and none of ${CONFIG_FILES.join(', ')} found in ${process.cwd()} (run "web-ai-evals init" to create one)`);
  const abs = path.resolve(found);
  let mod: { default?: EvalConfig };
  try {
    mod = (await import(pathToFileURL(abs).href)) as { default?: EvalConfig };
  } catch (err) {
    if (/Cannot use import statement outside a module/.test((err as Error).message)) {
      throw new Error(
        `${found} uses import, but Node loads it as CommonJS. Rename it to ${found.replace(/\.(ts|js)$/, '.m$1')}, or set "type": "module" in package.json.`,
      );
    }
    throw err;
  }
  if (!mod.default) throw new Error(`${found} must export a config as default export`);
  return resolveConfig(mod.default, path.dirname(abs));
}
