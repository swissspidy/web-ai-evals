import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium, type BrowserContext } from 'playwright';
import type { BrowserConfig } from './config.js';

/**
 * Playwright's default Chromium switches break built-in AI:
 * - `--disable-component-update` stops the component updater that downloads Gemini Nano.
 * - `--disable-background-networking` blocks the model manifest fetch.
 * - `--disable-features=...,OptimizationHints,Translate,...` disables the on-device
 *   model service and the Translator backend.
 * - `--disable-extensions` blocks extension polyfills (WebAI Studio's Classifier).
 * - `--optimization-guide-performance-class=8` (added in Playwright 1.66,
 *   microsoft/playwright#43992) forces `kGpuBlocked`, caches it with an empty
 *   `performance_class_gpu_id` ("0:0:") in `Local State`, and silently pushes
 *   Chrome onto the CPU on-device model (blocking GPU-only models like Gemma 4).
 * We drop those defaults and re-add the harmless part of Playwright's feature list.
 */
export const IGNORED_DEFAULT_ARGS = [
  '--disable-component-update',
  '--disable-background-networking',
  '--disable-field-trial-config',
  '--disable-extensions',
  '--disable-component-extensions-with-background-pages',
  '--disable-default-apps',
  '--optimization-guide-performance-class=8',
];

const KEEP_DISABLED_FEATURES = [
  'AvoidUnnecessaryBeforeUnloadCheckSync',
  'DestroyProfileOnBrowserClose',
  'DialMediaRouteProvider',
  'GlobalMediaControls',
  'MediaRouter',
  'LensOverlay',
  'msForceBrowserSignIn',
];

/**
 * Flag presets. They only help on machines that meet Chrome's requirements;
 * they cannot make an unsupported device run Gemini Nano.
 */
export const FLAG_PRESETS: Record<string, { enable?: string[]; args?: string[] }> = {
  /** Writer/Rewriter/Proofreader developer trials (chrome://flags #writer-api etc.). */
  'writing-apis': { enable: ['AIWriterAPI', 'AIRewriterAPI', 'AIProofreadingAPI'] },
  /** Prompt API sampling parameters (chrome://flags/#prompt-api-sampling-mode). */
  'sampling-mode': { enable: ['AIPromptAPIParams'] },
  /** Force the CPU backend of the on-device model service. */
  'force-cpu': { enable: ['OnDeviceModelForceCpuBackend'] },
  /**
   * Gemma 4 instead of Gemini Nano for every built-in AI API
   * (chrome://flags/#gemma4-for-built-in-ai). Use a separate browser id, and so a
   * separate profile, so Gemini Nano and Gemma 4 can be compared in one run.
   */
  gemma4: { enable: ['AIApiFoundationalModel:model_version/v4', 'OptimizationGuideManifestBroker'] },
  /**
   * The Decisions API (`DecisionModel`, chrome://flags/#decisions-api). Only the API
   * feature: the full flag also forces Gemma 4 onto the CPU for every built-in API.
   */
  decisions: { enable: ['AIDecisionModelAPI'] },
  /**
   * Multi-Token Prediction (speculative decoding) for built-in AI
   * (chrome://flags/#built-in-ai-mtp), with the Gemma 4 and sampling-mode features it
   * needs. The Summarizer uses it by default; the Prompt API only with greedy sampling
   * (`generation.samplingMode: 'most-predictable'`).
   */
  mtp: { enable: ['AIApiFoundationalModel:model_version/v4', 'AIPromptAPIParams', 'OnDeviceModelSpeculativeDecoding', 'OptimizationGuideManifestBroker'] },
  /** WebGPU on Linux / software adapters (needed for WebLLM without a supported GPU driver). */
  'unsafe-webgpu': { args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader'], enable: ['Vulkan'] },
};

export function browserArgs(config: BrowserConfig): { args: string[]; flags: string[] } {
  const enable = [...(config.enableFeatures ?? [])];
  const args = [...(config.args ?? [])];
  for (const name of config.presets ?? []) {
    const preset = FLAG_PRESETS[name];
    if (!preset) throw new Error(`unknown flag preset "${name}" (known: ${Object.keys(FLAG_PRESETS).join(', ')})`);
    enable.push(...(preset.enable ?? []));
    args.push(...(preset.args ?? []));
  }
  const disable = [...new Set([...KEEP_DISABLED_FEATURES, ...(config.disableFeatures ?? [])])];
  const uniqueEnable = [...new Set(['CDPScreenshotNewSurface', ...enable])];
  const uniqueArgs = [...new Set(args)];
  // Chrome uses the last occurrence of a switch, so these override Playwright's own lists.
  uniqueArgs.push(`--disable-features=${disable.join(',')}`);
  uniqueArgs.push(`--enable-features=${uniqueEnable.join(',')}`);
  return { args: uniqueArgs, flags: [...uniqueArgs] };
}

export function proxyFor(config: BrowserConfig): { server: string; bypass: string } | undefined {
  if (config.proxy === false) return undefined;
  const server = config.proxy ?? process.env.HTTPS_PROXY ?? process.env.https_proxy;
  return server ? { server, bypass: '127.0.0.1,localhost,::1' } : undefined;
}

export interface LaunchedBrowser {
  context: BrowserContext;
  profileDir: string;
  flags: string[];
  version: string;
}

/**
 * Detects a profile whose cached `performance_class` was pinned to 8 (`kGpuBlocked`)
 * by an override switch such as Playwright 1.66's `--optimization-guide-performance-class=8`.
 * Chromium writes an empty `DeviceInfo` (`"0:0:"`) alongside the current browser version
 * and otherwise reuses that cached value until the browser updates.
 */
export async function hasOverriddenPerformanceClass(profileDir: string): Promise<boolean> {
  const raw = await readFile(path.join(profileDir, 'Local State'), 'utf8').catch(() => undefined);
  if (!raw) return false;
  try {
    const od = (JSON.parse(raw) as { optimization_guide?: { on_device?: { performance_class?: number; performance_class_gpu_id?: string } } })
      .optimization_guide?.on_device;
    return od?.performance_class === 8 && od.performance_class_gpu_id === '0:0:';
  } catch {
    return false;
  }
}

export async function launchBrowser(config: BrowserConfig & { id: string }, profilesDir: string): Promise<LaunchedBrowser> {
  const profileDir = config.profileDir ?? path.join(profilesDir, config.id);
  await mkdir(profileDir, { recursive: true });
  const explicitPerfClass = config.args?.some((a) => a.startsWith('--optimization-guide-performance-class='));
  // Ask Chrome/Edge to re-run its own hardware classification once if a prior
  // Playwright launch cached the `kGpuBlocked` ("0:0:") override in this profile.
  const refreshPerfClass = config.channel !== 'chromium' && !explicitPerfClass && (await hasOverriddenPerformanceClass(profileDir));
  const { args, flags } = browserArgs(
    refreshPerfClass
      ? { ...config, enableFeatures: [...(config.enableFeatures ?? []), 'OnDeviceModelFetchPerformanceClassEveryStartup'] }
      : config,
  );
  const ignoreDefaultArgs = config.args?.includes('--optimization-guide-performance-class=8')
    ? IGNORED_DEFAULT_ARGS.filter((a) => a !== '--optimization-guide-performance-class=8')
    : IGNORED_DEFAULT_ARGS;
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: config.channel === 'chromium' ? undefined : config.channel,
    executablePath: config.executablePath ?? (config.channel === 'chromium' ? process.env.WAE_CHROMIUM_EXECUTABLE : undefined),
    headless: config.headless ?? false,
    args,
    ignoreDefaultArgs,
    proxy: proxyFor(config),
    viewport: { width: 1000, height: 700 },
  });
  const version = context.browser()?.version() ?? (await versionViaCdp(context));
  return { context, profileDir, flags, version };
}

async function versionViaCdp(context: BrowserContext): Promise<string> {
  const page = context.pages()[0] ?? (await context.newPage());
  const session = await context.newCDPSession(page);
  try {
    const v = (await session.send('Browser.getVersion')) as { product: string };
    return v.product.replace(/^[^/]+\//, '');
  } finally {
    await session.detach().catch(() => {});
  }
}
