import type { BrowserFreshness } from '../core/index.js';
import type { BrowserChannel } from './config.js';

/**
 * Is the installed browser the latest release of its channel? Built-in models
 * and their quality change with browser releases, so numbers from an old
 * browser describe a release nobody runs any more. Latest versions come from
 * Chrome's public version history API and Microsoft Edge's public update API;
 * nothing about the machine is sent.
 */

const CHROME_CHANNELS: Partial<Record<BrowserChannel, string>> = {
  chrome: 'stable',
  'chrome-beta': 'beta',
  'chrome-dev': 'dev',
  'chrome-canary': 'canary',
};

const EDGE_CHANNELS: Partial<Record<BrowserChannel, string>> = {
  msedge: 'Stable',
  'msedge-beta': 'Beta',
  'msedge-dev': 'Dev',
  'msedge-canary': 'Canary',
};

/** Edge update API platform name for this machine. */
export function edgePlatform(platform: NodeJS.Platform = process.platform): string | undefined {
  if (platform === 'darwin') return 'MacOS';
  if (platform === 'win32') return 'Windows';
  if (platform === 'linux') return 'Linux';
  return undefined;
}

/** Version history platform name for this machine. */
export function chromePlatform(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | undefined {
  if (platform === 'darwin') return arch === 'arm64' ? 'mac_arm64' : 'mac';
  if (platform === 'win32') return arch === 'arm64' ? 'win_arm64' : 'win64';
  if (platform === 'linux') return 'linux';
  return undefined;
}

/** Compare dotted versions numerically: negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

interface Release {
  version: string;
  fraction: number;
}

export interface LatestVersions {
  /** Newest version served to every user of the channel. */
  latest: string;
  /** Newest version in a partial rollout, when newer than `latest`. */
  rollingOut?: string;
}

/** The current releases of a Chrome channel, or undefined when the lookup fails or the channel isn't Chrome's. */
export async function latestChromeVersions(
  channel: BrowserChannel,
  options: { platform?: string; timeoutMs?: number; fetch?: typeof fetch } = {},
): Promise<LatestVersions | undefined> {
  const c = CHROME_CHANNELS[channel];
  const p = options.platform ?? chromePlatform();
  if (!c || !p) return undefined;
  const url = `https://versionhistory.googleapis.com/v1/chrome/platforms/${p}/channels/${c}/versions/all/releases?filter=endtime=none&order_by=version%20desc`;
  try {
    const res = await (options.fetch ?? fetch)(url, { signal: AbortSignal.timeout(options.timeoutMs ?? 5000) });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { releases?: Release[] };
    const releases = (body.releases ?? []).filter((r) => /^\d+(\.\d+)*$/.test(r.version));
    if (!releases.length) return undefined;
    releases.sort((a, b) => compareVersions(b.version, a.version));
    const full = releases.find((r) => r.fraction >= 1) ?? releases[releases.length - 1];
    // Releases at fraction 0 are announced but not served to anyone yet.
    const rolling = releases.find((r) => r.fraction > 0 && compareVersions(r.version, full.version) > 0);
    return { latest: full.version, rollingOut: rolling?.version };
  } catch {
    return undefined;
  }
}

/** Compare an installed version with the channel's latest. */
export function freshness(installed: string, latest: LatestVersions, checkedAt = new Date()): BrowserFreshness {
  const major = (v: string) => Number(v.split('.')[0]);
  const status =
    compareVersions(installed, latest.latest) >= 0 ? 'latest' : major(installed) < major(latest.latest) ? 'behind-major' : 'behind-patch';
  return { status, latest: latest.latest, rollingOut: latest.rollingOut, checkedAt: checkedAt.toISOString() };
}

interface EdgeProduct {
  Product?: string;
  Releases?: Array<{ Platform?: string; ProductVersion?: string }>;
}

/** The current release of a Microsoft Edge channel, or undefined when the lookup fails or the channel isn't Edge's. */
export async function latestEdgeVersions(
  channel: BrowserChannel,
  options: { platform?: string; timeoutMs?: number; fetch?: typeof fetch } = {},
): Promise<LatestVersions | undefined> {
  const c = EDGE_CHANNELS[channel];
  const p = options.platform ?? edgePlatform();
  if (!c || !p) return undefined;
  try {
    const res = await (options.fetch ?? fetch)('https://edgeupdates.microsoft.com/api/products', { signal: AbortSignal.timeout(options.timeoutMs ?? 5000) });
    if (!res.ok) return undefined;
    const products = (await res.json()) as EdgeProduct[];
    if (!Array.isArray(products)) return undefined;
    const product = products.find((x) => x.Product === c);
    const versions = (product?.Releases ?? [])
      .filter((r) => r.Platform === p && typeof r.ProductVersion === 'string' && /^\d+(\.\d+)*$/.test(r.ProductVersion))
      .map((r) => r.ProductVersion!)
      .sort((a, b) => compareVersions(b, a));
    return versions.length ? { latest: versions[0] } : undefined;
  } catch {
    return undefined;
  }
}

/** Look up and compare in one go; undefined when the channel can't be checked or the lookup fails. */
export async function checkFreshness(channel: BrowserChannel, installed: string): Promise<BrowserFreshness | undefined> {
  if (process.env.WAE_NO_VERSION_CHECK) return undefined;
  const latest = channel in CHROME_CHANNELS ? await latestChromeVersions(channel) : await latestEdgeVersions(channel);
  return latest ? freshness(installed, latest) : undefined;
}

/** One line for logs and reports. */
export function describeFreshness(id: string, installed: string, f: BrowserFreshness): string {
  if (f.status === 'latest') return `${id} ${installed} is the latest release of its channel`;
  return `${id} ${installed} is ${f.status === 'behind-major' ? 'a major version' : 'a patch'} behind the latest release (${f.latest})`;
}
