import { readdir, readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function hostInfo() {
  return {
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    cpuModel: os.cpus()[0]?.model?.trim(),
    cores: os.cpus().length,
    memoryBytes: os.totalmem(),
  };
}

interface InstalledModel {
  /** Component version, e.g. "2025.8.21.1028". */
  component: string;
  /** Asset id from Local State's ledger, e.g. "nano_v3_cpu_component" or "gemma4_component". */
  asset?: string;
  baseModel?: string;
  baseModelVersion?: string;
}

async function readManifest(dir: string): Promise<{ baseModel?: string; baseModelVersion?: string }> {
  try {
    const m = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')) as { BaseModelSpec?: { name?: string; version?: string } };
    return { baseModel: m.BaseModelSpec?.name, baseModelVersion: m.BaseModelSpec?.version };
  } catch {
    return {};
  }
}

/**
 * Built-in model versions are not exposed to JavaScript, so we read them from
 * the profile. Chrome uses two layouts:
 * - `OptGuideOnDeviceModel/<version>/` for Gemini Nano, and
 * - `OptGuideManifestModel/<asset hash>/<version>/` for models installed by the
 *   manifest broker (e.g. Gemma 4 via chrome://flags/#gemma4-for-built-in-ai).
 * Each carries a `manifest.json` naming the base model. Local State's asset
 * ledger maps the hash directories to asset ids. When a profile holds several
 * models, `preferGemma4` (the Gemma 4 flag is on) picks the active one.
 * Returns undefined when nothing is installed.
 */
export async function builtInModelVersions(
  profileDir: string,
  options: { preferGemma4?: boolean } = {},
): Promise<Record<string, string> | undefined> {
  const out: Record<string, string> = {};
  const manifestVersion = await latestVersionDir(path.join(profileDir, 'OptimizationGuideModelsManifest'));
  if (manifestVersion) out.modelsManifest = manifestVersion;

  const installed: InstalledModel[] = [];
  const legacy = await latestVersionDir(path.join(profileDir, 'OptGuideOnDeviceModel'));
  if (legacy) installed.push({ component: legacy, ...(await readManifest(path.join(profileDir, 'OptGuideOnDeviceModel', legacy))) });

  let ledger: Record<string, { asset_id?: string; requested_version?: string }> = {};
  const localState = await readFile(path.join(profileDir, 'Local State'), 'utf8').catch(() => undefined);
  if (localState) {
    try {
      const og = (JSON.parse(localState) as { optimization_guide?: Record<string, any> }).optimization_guide;
      const od = og?.on_device;
      if (od?.performance_class !== undefined) out.performanceClass = String(od.performance_class);
      if (od?.vram_mb !== undefined) out.vramMb = String(od.vram_mb);
      if (od?.model_crash_count !== undefined) out.modelCrashCount = String(od.model_crash_count);
      ledger = og?.model_execution?.manifest_asset_ledger ?? {};
      for (const entry of Object.values(ledger)) {
        if (entry.asset_id) out[`asset:${entry.asset_id}`] = entry.requested_version ?? '';
      }
    } catch {
      /* ignore */
    }
  }
  for (const [hash, entry] of Object.entries(ledger)) {
    const dir = path.join(profileDir, 'OptGuideManifestModel', hash);
    const version = entry.requested_version ?? (await latestVersionDir(dir));
    if (!version) continue;
    // The manifest sits in a version folder, or (in some Chrome versions) directly in the asset folder.
    // Record the version of the folder the manifest came from.
    let found = version;
    let m = await readManifest(path.join(dir, version));
    if (!m.baseModel) m = await readManifest(dir);
    if (!m.baseModel) {
      const latest = await latestVersionDir(dir);
      if (latest && latest !== version) {
        m = await readManifest(path.join(dir, latest));
        if (m.baseModel) found = latest;
      }
    }
    // Only count models whose files are actually on disk.
    if (m.baseModel) installed.push({ component: found, asset: entry.asset_id, ...m });
    else if (entry.asset_id && !entry.asset_id.startsWith('nano')) {
      // Files are present but there is no readable manifest: name the model after its asset id,
      // with the version of the folder that holds the files.
      const withFiles = (await hasFiles(path.join(dir, version))) ? version : await latestVersionWithFiles(dir);
      if (withFiles) installed.push({ component: withFiles, asset: entry.asset_id, baseModel: entry.asset_id.replace(/_component$/, '') });
    }
  }
  // The legacy directory holds Nano; tag it with its asset id when the ledger has one.
  const nanoAsset = Object.values(ledger).find((e) => e.asset_id?.startsWith('nano') && e.requested_version === legacy);
  if (legacy && installed[0] && !installed[0].asset && nanoAsset?.asset_id) installed[0].asset = nanoAsset.asset_id;

  const isGemma4 = (m: InstalledModel) => /gemma4/i.test(`${m.baseModel ?? ''} ${m.asset ?? ''}`);
  // The Gemma 4 files may not be found on disk (the layout changes between Chrome versions),
  // but the ledger says which Gemma 4 asset the browser requested. Use it as the active model
  // when the Gemma 4 flag is on, without listing it as installed.
  let requestedGemma4: InstalledModel | undefined;
  if (options.preferGemma4 && !installed.some(isGemma4)) {
    const requested = Object.values(ledger).find((e) => /^gemma4_component$/i.test(e.asset_id ?? '') && e.requested_version)
      ?? Object.values(ledger).find((e) => /gemma4/i.test(e.asset_id ?? '') && e.requested_version);
    if (requested?.asset_id && requested.requested_version) {
      requestedGemma4 = { component: requested.requested_version, asset: requested.asset_id, baseModel: requested.asset_id.replace(/_component$/, '') };
    }
  }
  // Only language models can be the active model: not auxiliary assets such as the proofreader
  // or summarizer expert models, which are listed in installedModels only.
  const isAuxiliary = (m: InstalledModel) => /expert|proofreader|speech|laya|translat|embedding/i.test(`${m.baseModel ?? ''} ${m.asset ?? ''}`);
  const candidates = installed.filter((m) => !isAuxiliary(m));
  const active = requestedGemma4 ?? candidates.find((m) => (options.preferGemma4 ? isGemma4(m) : !isGemma4(m))) ?? candidates[0];
  if (active) {
    out.onDeviceModel = active.component;
    if (active.asset) out.activeAsset = active.asset;
    if (active.baseModel) out.baseModel = active.baseModel;
    if (active.baseModelVersion) out.baseModelVersion = active.baseModelVersion;
  }
  // List what's on disk whenever it says more than the active model does.
  if (installed.length > 1 || (installed.length === 1 && installed[0] !== active)) out.installedModels = installed.map((m) => `${m.baseModel ?? '?'}@${m.component}`).join(', ');
  return Object.keys(out).length ? out : undefined;
}

/**
 * Model versions for Chrome's Translator API. It uses TranslateKit and language
 * pack components (`TranslateKit/<version>/`, `TranslateKit<Pair>/<version>/`),
 * not Gemini Nano or Gemma 4. Returns undefined when nothing is installed.
 */
export async function translatorModelVersions(profileDir: string): Promise<Record<string, string> | undefined> {
  const out: Record<string, string> = {};
  const runtime = await latestVersionDir(path.join(profileDir, 'TranslateKit'));
  if (runtime) {
    out.translateKit = runtime;
    out.baseModel = 'TranslateKit';
  }
  const entries = await readdir(profileDir, { withFileTypes: true }).catch(() => []);
  const packs = entries
    .filter((e) => e.isDirectory() && /^TranslateKit.+/.test(e.name))
    .map((e) => e.name)
    .sort();
  for (const name of packs) {
    const version = await latestVersionDir(path.join(profileDir, name));
    if (version) out[`pack:${name}`] = version;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Model versions for the Decisions API (`DecisionModel`).
 * - `backend: 'language-model'` runs on the browser's foundational on-device
 *   language model, so it tracks the same model and component versions as the
 *   Prompt API.
 * - Other backends (e.g. `'embedding-gemma-v1'`, the default) do not use
 *   Gemini Nano or Gemma 4; they track `OptimizationGuideModelsManifest` and
 *   any embedding/decision assets recorded in the profile's manifest ledger.
 */
export async function decisionModelVersions(
  profileDir: string,
  options: { backend?: string; preferGemma4?: boolean } = {},
): Promise<Record<string, string> | undefined> {
  if (options.backend === 'language-model') {
    return builtInModelVersions(profileDir, { preferGemma4: options.preferGemma4 });
  }
  const out: Record<string, string> = {};
  const manifestVersion = await latestVersionDir(path.join(profileDir, 'OptimizationGuideModelsManifest'));
  if (manifestVersion) out.modelsManifest = manifestVersion;

  let ledger: Record<string, { asset_id?: string; requested_version?: string }> = {};
  const localState = await readFile(path.join(profileDir, 'Local State'), 'utf8').catch(() => undefined);
  if (localState) {
    try {
      const og = (JSON.parse(localState) as { optimization_guide?: Record<string, any> }).optimization_guide;
      ledger = og?.model_execution?.manifest_asset_ledger ?? {};
    } catch {
      /* ignore */
    }
  }
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const backendNeedle = options.backend ? norm(options.backend) : undefined;
  const matchesBackend = (id: string) => !!backendNeedle && norm(id).includes(backendNeedle);
  const matchesDecision = (id: string) => /embedding|decision/i.test(id) || matchesBackend(id);

  const installed: InstalledModel[] = [];
  for (const [hash, entry] of Object.entries(ledger)) {
    if (!entry.asset_id || !matchesDecision(entry.asset_id)) continue;
    out[`asset:${entry.asset_id}`] = entry.requested_version ?? '';
    const dir = path.join(profileDir, 'OptGuideManifestModel', hash);
    const version = entry.requested_version ?? (await latestVersionDir(dir));
    if (!version) continue;
    let found = version;
    let m = await readManifest(path.join(dir, version));
    if (!m.baseModel) m = await readManifest(dir);
    if (!m.baseModel) {
      const latest = await latestVersionDir(dir);
      if (latest && latest !== version) {
        m = await readManifest(path.join(dir, latest));
        if (m.baseModel) found = latest;
      }
    }
    // Only count assets whose files are actually present on disk.
    if (m.baseModel) {
      installed.push({ component: found, asset: entry.asset_id, ...m });
    } else {
      const withFiles = (await hasFiles(path.join(dir, version))) ? version : await latestVersionWithFiles(dir);
      if (withFiles) installed.push({ component: withFiles, asset: entry.asset_id, baseModel: entry.asset_id.replace(/_component$/, '') });
    }
  }
  const byBackend = backendNeedle
    ? installed.filter((m) => (m.asset ? matchesBackend(m.asset) : false) || (m.baseModel ? matchesBackend(m.baseModel) : false))
    : installed;
  const active = byBackend.length === 1 ? byBackend[0] : undefined;
  if (active) {
    out.onDeviceModel = active.component;
    if (active.asset) out.activeAsset = active.asset;
    if (active.baseModel) out.baseModel = active.baseModel;
    if (active.baseModelVersion) out.baseModelVersion = active.baseModelVersion;
  }
  if (installed.length > 1 || (installed.length === 1 && installed[0] !== active)) {
    out.installedModels = installed.map((m) => `${m.baseModel ?? '?'}@${m.component}`).join(', ');
  }
  return Object.keys(out).length ? out : undefined;
}

/** The newest version folder of an asset directory that holds files. */
async function latestVersionWithFiles(dir: string): Promise<string | undefined> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const versions = entries.filter((e) => e.isDirectory() && /^\d+(\.\d+)*$/.test(e.name)).map((e) => e.name);
  versions.sort((a, b) => compareVersions(b, a));
  for (const v of versions) if (await hasFiles(path.join(dir, v))) return v;
  return undefined;
}

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** Whether a directory (searched a few levels deep) holds any non-empty file. */
async function hasFiles(dir: string, depth = 0): Promise<boolean> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && (await stat(p).catch(() => ({ size: 0 }))).size > 0) return true;
    if (e.isDirectory() && depth < 3 && (await hasFiles(p, depth + 1))) return true;
  }
  return false;
}

async function latestVersionDir(dir: string): Promise<string | undefined> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const versions = entries.filter((e) => e.isDirectory() && /^\d+(\.\d+)*$/.test(e.name)).map((e) => e.name);
  versions.sort(compareVersions);
  return versions.at(-1);
}

/** Total size of the model-related folders of a profile (download activity signal). */
export async function dirBytes(profileDir: string): Promise<number> {
  let total = 0;
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory() && depth < 4) await walk(p, depth + 1);
      else if (e.isFile()) total += (await stat(p).catch(() => ({ size: 0 }))).size;
    }
  };
  for (const d of ['OptGuideOnDeviceModel', 'OptGuideManifestModel', 'component_crx_cache', 'TranslateKit', 'optimization_guide_model_store']) {
    await walk(path.join(profileDir, d), 0);
  }
  return total;
}
