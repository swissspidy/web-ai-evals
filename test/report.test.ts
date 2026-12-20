import { describe, expect, it } from 'vitest';
import type { CellResult, RunFile } from 'web-ai-evals';
import { diffRuns, renderDiff, renderMarkdown, renderReport } from 'web-ai-evals/report';

function cell(browser: string, version: string, modelVersion: string, accuracy: number, ttft: number, output = 'positive'): CellResult {
  const dist = (v: number) => ({ n: 1, mean: v, p50: v, p90: v, p95: v, min: v, max: v });
  return {
    key: `sentiment/nano/${browser}`,
    dataset: { id: 'sentiment', sha256: 'abc', examples: 1 },
    task: { type: 'classify', labels: ['positive', 'negative'] },
    backend: { id: 'nano', kind: 'prompt-api' },
    environment: {
      browser: { id: browser, name: 'Google Chrome', channel: browser, version, userAgent: 'ua', headless: false },
      os: { platform: 'linux', release: '6', arch: 'x64' },
      hardware: { cores: 4 },
      webgpu: false,
      crossOriginIsolated: true,
      backend: { kind: 'prompt-api', model: 'v3Nano', modelVersion },
      flags: [],
    },
    load: { status: 'ok', availabilityBefore: { availability: 'available' }, downloaded: false, loadMs: 1000 },
    results: [{ exampleId: 'e1', phase: 'cold', repeat: 1, status: 'ok', output, attempts: 1, timings: { totalMs: ttft + 10, ttftMs: ttft }, scores: { accuracy } }],
    summary: { total: 1, ok: 1, errors: 0, timeouts: 0, unavailable: 0, scores: { accuracy }, aggregates: {}, ttftMs: dist(ttft), totalMs: dist(ttft + 10) },
    scorers: ['accuracy'],
  };
}

function run(id: string, cells: CellResult[]): RunFile {
  return {
    schemaVersion: 1,
    runId: id,
    startedAt: '2026-09-29T00:00:00Z',
    finishedAt: '2026-09-29T00:01:00Z',
    tool: { name: 't', version: '0' },
    host: { platform: 'linux', release: '6', arch: 'x64', cores: 4, memoryBytes: 1 },
    cells,
  };
}

describe('diffRuns', () => {
  it('flags model version changes, score changes and latency changes', () => {
    const a = run('a', [cell('chrome', '154', '2025.1', 1, 100)]);
    const b = run('b', [cell('chrome', '155', '2025.2', 0.5, 300, 'negative')]);
    const d = diffRuns(a, b);
    expect(d.cells).toHaveLength(1);
    expect(d.flags.join('\n')).toContain('backend.modelVersion changed: 2025.1 → 2025.2');
    expect(d.flags.join('\n')).toContain('accuracy regressed');
    expect(d.flags.join('\n')).toContain('ttftMs.p50 changed ×3.00');
    expect(d.cells[0].changedOutputs).toHaveLength(1);
    // Browser version alone is recorded but not flagged by default.
    expect(d.cells[0].envChanges.map((e) => e.field)).toContain('browser.version');
  });
  it('compares two browsers within one run', () => {
    const r = run('a', [cell('chrome', '154', 'v1', 1, 100), cell('chrome-canary', '156', 'v2', 1, 100)]);
    const d = diffRuns(r, r, { browsers: { before: 'chrome', after: 'chrome-canary' } });
    expect(d.cells).toHaveLength(1);
    expect(d.flags).toEqual(['sentiment/nano (chrome → chrome-canary): backend.modelVersion changed: v1 → v2']);
  });
  it('does not flag device state or cells only one of two compared browsers runs', async () => {
    const withComponents = (browser: string, performanceClass: string) => {
      const c = cell(browser, '159', 'v1', 1, 100);
      c.environment.backend.details = { builtInComponents: { performanceClass, onDeviceModel: '2026.11.3.1140' } };
      return c;
    };
    const extra = cell('chrome-gemma4', '159', 'v1', 1, 100);
    extra.backend = { id: 'gemma4-builtin', kind: 'prompt-api' };
    const r = run('a', [withComponents('chrome-gemma4', '6'), withComponents('chrome-gemma4-mtp', '5'), extra]);
    const d = diffRuns(r, r, { browsers: { before: 'chrome-gemma4', after: 'chrome-gemma4-mtp' } });
    expect(d.flags).toEqual([]);
    expect(d.onlyBefore).toEqual(['sentiment/gemma4-builtin']);
    const { renderDiffMarkdown } = await import('web-ai-evals/report');
    expect(renderDiffMarkdown(d)).toContain('only before: sentiment/gemma4-builtin');
    // A different on-device model is still flagged.
    const other = withComponents('chrome-gemma4-mtp', '6');
    (other.environment.backend.details!.builtInComponents as Record<string, string>).onDeviceModel = '2026.12.1.1';
    expect(diffRuns(r, run('b', [other]), { browsers: { before: 'chrome-gemma4', after: 'chrome-gemma4-mtp' } }).flags.join()).toContain('builtInComponents changed');
  });
  it('flags prompt changes between runs by hash without publishing raw prompt text', async () => {
    const a = cell('chrome', '154', 'v1', 1, 100);
    a.task = { ...a.task, prompt: 'SECRET_OLD_PROMPT: {{text}}' };
    const b = cell('chrome', '154', 'v1', 1, 100);
    b.task = { ...b.task, prompt: 'SECRET_NEW_PROMPT: {{text}}' };
    const d = diffRuns(run('a', [a]), run('b', [b]));
    expect(d.flags.join('\n')).toMatch(/task\.prompt changed: sha256:[0-9a-f]{12} → sha256:[0-9a-f]{12}/);
    const { renderDiffMarkdown } = await import('web-ai-evals/report');
    for (const rendered of [d.flags.join('\n'), renderDiff(d), renderDiffMarkdown(d)]) {
      expect(rendered).not.toContain('SECRET_OLD_PROMPT');
      expect(rendered).not.toContain('SECRET_NEW_PROMPT');
    }
  });
  it('reports no flags for identical runs', () => {
    const r = run('a', [cell('chrome', '154', 'v1', 1, 100)]);
    expect(diffRuns(r, r).flags).toEqual([]);
  });
});

describe('rendering', () => {
  it('renders self-contained HTML with escaped content', () => {
    const html = renderReport([run('a', [cell('chrome', '154', 'v1', 1, 100, '<script>alert(1)</script>')])], { title: 'T' });
    expect(html).toContain('<title>T</title>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toMatch(/<script[^>]+src=/);
    const diff = renderDiff(diffRuns(run('a', [cell('chrome', '154', 'v1', 1, 100)]), run('b', [cell('chrome', '154', 'v2', 1, 100)])));
    expect(diff).toContain('need attention');
    expect(renderMarkdown([run('a', [cell('chrome', '154', 'v1', 1, 100)])])).toContain('| nano |');
  });

  it('suppresses chunk-based tokens/s from tiny n in Markdown, HTML and diffs', () => {
    const c = cell('chrome', '159', 'v1', 0.812, 4);
    c.backend = { id: 'chrome-translator', kind: 'translator' };
    c.results = [
      ...Array.from({ length: 6 }, (_, i) => ({
        exampleId: `e${i}`,
        phase: 'warm' as const,
        repeat: 1,
        status: 'ok' as const,
        output: 'ok',
        attempts: 1,
        timings: { totalMs: 5, ttftMs: 4, tokensPerSecond: 427.4, tokensPerSecondBasis: 'chunks' as const, tokenCountSource: 'chunks' as const, chunks: 2 },
        scores: { accuracy: 1 },
      })),
      ...Array.from({ length: 194 }, (_, i) => ({
        exampleId: `s${i}`,
        phase: 'warm' as const,
        repeat: 1,
        status: 'ok' as const,
        output: 'ok',
        attempts: 1,
        timings: { totalMs: 4, ttftMs: 4, chunks: 1 },
        scores: { accuracy: 1 },
      })),
    ];
    c.summary = {
      ...c.summary,
      total: 200,
      ok: 200,
      tokensPerSecond: { n: 6, mean: 427.4, p50: 427.4, p90: 427.4, p95: 427.4, min: 427.4, max: 427.4 },
    };
    expect(renderMarkdown([run('a', [c])])).not.toContain('427.4');
    expect(renderReport([run('a', [c])])).not.toContain('427.4');
    const d = diffRuns(run('a', [c]), run('b', [c]));
    expect(d.cells[0].latency.find((l) => l.metric === 'tokensPerSecond.p50')?.before).toBeUndefined();
  });
});

describe('latestRun', () => {
  it('finds the newest run with the same config name', async () => {
    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { latestRun } = await import('web-ai-evals');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-hist-'));
    const mk = (id: string, name: string) => ({ ...run(id, [cell('chrome', '154', 'v1', 1, 100)]), name });
    await writeFile(path.join(dir, '2026-09-01.json'), JSON.stringify(mk('old', 'n')));
    await writeFile(path.join(dir, '2026-09-02.json'), JSON.stringify(mk('mid', 'n')));
    await writeFile(path.join(dir, '2026-09-03.json'), JSON.stringify(mk('other', 'x')));
    await writeFile(path.join(dir, '2026-09-04.json'), JSON.stringify(mk('new', 'n')));
    expect((await latestRun(dir, 'n', path.join(dir, '2026-09-04.json')))?.run.runId).toBe('mid');
    expect((await latestRun(dir, 'x'))?.run.runId).toBe('other');
  });
});

describe('diff thresholds', () => {
  it('uses a relative threshold for unbounded metrics like word counts', () => {
    const withWords = (words: number) => {
      const c = cell('chrome', '154', 'v1', 1, 100);
      c.summary.scores.words = words;
      c.scorers.push('words');
      return c;
    };
    expect(diffRuns(run('a', [withWords(41)]), run('b', [withWords(42.3)])).flags).toEqual([]);
    expect(diffRuns(run('a', [withWords(40)]), run('b', [withWords(60)])).flags.join()).toContain('words changed');
    const withEce = (ece: number) => {
      const c = cell('chrome', '154', 'v1', 1, 100);
      c.summary.aggregates['decisions.ece'] = ece;
      return c;
    };
    expect(diffRuns(run('a', [withEce(0.3)]), run('b', [withEce(0.1)])).flags.join()).toContain('decisions.ece improved');
    expect(diffRuns(run('a', [withEce(0.1)]), run('b', [withEce(0.3)])).flags.join()).toContain('decisions.ece regressed');
  });
});

describe('review fixes', () => {
  it('flags cells missing from the after run and metrics present on one side', () => {
    const a = run('a', [cell('chrome', '154', 'v1', 1, 100), cell('chrome-beta', '155', 'v1', 1, 100)]);
    const b = run('b', [cell('chrome', '154', 'v1', 1, 100)]);
    expect(diffRuns(a, b).flags).toEqual(['sentiment/nano/chrome-beta: missing from the after run']);
    const withExtra = cell('chrome', '154', 'v1', 1, 100);
    withExtra.summary.scores.judge = 0.5;
    expect(diffRuns(run('a', [cell('chrome', '154', 'v1', 1, 100)]), run('b', [withExtra])).flags).toEqual([
      'sentiment/nano/chrome: judge added',
    ]);
  });
  it('records headless changes', () => {
    const h = cell('chrome', '154', 'v1', 1, 100);
    h.environment.browser.headless = true;
    const d = diffRuns(run('a', [cell('chrome', '154', 'v1', 1, 100)]), run('b', [h]));
    expect(d.cells[0].envChanges.map((e) => e.field)).toContain('browser.headless');
  });
  it('keeps cells from two runs on the same kind of host apart', () => {
    const html = renderReport([
      run('a', [cell('chrome', '154', 'v1', 1, 100, 'out-from-run-a')]),
      run('b', [cell('chrome', '154', 'v1', 1, 100, 'out-from-run-b')]),
    ]);
    expect(html).toContain('out-from-run-a');
    expect(html).toContain('out-from-run-b');
    expect(html).toContain('#1');
    expect(html).toContain('#2');
  });
  it('escapes pipes in Markdown tables', () => {
    const c = cell('chrome', '154', 'v1', 1, 100);
    c.backend.id = 'a|b';
    expect(renderMarkdown([run('a', [c])])).toContain('| a\\|b |');
  });
});

describe('renderMarkdown', () => {
  it('shows the run notes', () => {
    const r = run('a', [cell('chrome', '154', 'v1', 1, 100)]);
    r.notes = ['browser edge failed to launch: boom'];
    expect(renderMarkdown([r])).toContain('> browser edge failed to launch: boom');
  });
});

describe('builtInModelVersions', () => {
  it('reads Nano from OptGuideOnDeviceModel and Gemma 4 from OptGuideManifestModel', async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { builtInModelVersions } = await import('web-ai-evals');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-profile-'));
    const manifest = (name: string, version: string) => JSON.stringify({ version: 'x', BaseModelSpec: { name, version } });
    await mkdir(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.21.1028'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.21.1028', 'manifest.json'), manifest('v3Nano', '2025.08.14.1358'));
    await mkdir(path.join(dir, 'OptGuideManifestModel', 'abc123', '2026.8.7.929'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideManifestModel', 'abc123', '2026.8.7.929', 'manifest.json'), manifest('gemma4-2b-it', '2026.06.10.0000'));
    await writeFile(
      path.join(dir, 'Local State'),
      JSON.stringify({
        optimization_guide: {
          on_device: { performance_class: 8, model_crash_count: 1 },
          model_execution: {
            manifest_asset_ledger: {
              abc123: { asset_id: 'gemma4_component', requested_version: '2026.8.7.929' },
              def456: { asset_id: 'nano_v3_cpu_component', requested_version: '2025.8.21.1028' },
            },
          },
        },
      }),
    );
    const nano = await builtInModelVersions(dir);
    expect(nano).toMatchObject({ baseModel: 'v3Nano', onDeviceModel: '2025.8.21.1028', activeAsset: 'nano_v3_cpu_component', modelCrashCount: '1' });
    const gemma = await builtInModelVersions(dir, { preferGemma4: true });
    expect(gemma).toMatchObject({ baseModel: 'gemma4-2b-it', baseModelVersion: '2026.06.10.0000', onDeviceModel: '2026.8.7.929', activeAsset: 'gemma4_component' });
    expect(gemma?.installedModels).toBe('v3Nano@2025.8.21.1028, gemma4-2b-it@2026.8.7.929');
    expect(await builtInModelVersions(await mkdtemp(path.join(os.tmpdir(), 'wae-empty-')))).toBeUndefined();
  });

  it('falls back to the ledger for Gemma 4 when its files are not where expected', async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { builtInModelVersions } = await import('web-ai-evals');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-profile-'));
    await mkdir(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.8.1141'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.8.1141', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'v3Nano', version: '2025.06.30.1229' } }));
    await writeFile(
      path.join(dir, 'Local State'),
      JSON.stringify({
        optimization_guide: {
          model_execution: {
            manifest_asset_ledger: {
              aaa: { asset_id: 'nano_v3_gpu_component', requested_version: '2025.8.8.1141' },
              bbb: { asset_id: 'gemma4_component', requested_version: '2026.11.3.1140' },
            },
          },
        },
      }),
    );
    expect(await builtInModelVersions(dir)).toMatchObject({ baseModel: 'v3Nano' });
    const viaLedger = await builtInModelVersions(dir, { preferGemma4: true });
    expect(viaLedger).toMatchObject({ baseModel: 'gemma4', onDeviceModel: '2026.11.3.1140', activeAsset: 'gemma4_component' });
    // The requested (not confirmed installed) Gemma 4 isn't listed as installed; Nano, found on disk, is.
    expect(viaLedger?.installedModels).toBe('v3Nano@2025.8.8.1141');
    // An asset folder with model files but no readable manifest is named after its asset id.
    await mkdir(path.join(dir, 'OptGuideManifestModel', 'ccc', '2026.6.3.1603'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideManifestModel', 'ccc', '2026.6.3.1603', 'weights.bin'), 'x');
    const ls = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(dir, 'Local State'), 'utf8'));
    ls.optimization_guide.model_execution.manifest_asset_ledger.ccc = { asset_id: 'proofreader_component', requested_version: '2026.6.3.1603' };
    await writeFile(path.join(dir, 'Local State'), JSON.stringify(ls));
    expect((await builtInModelVersions(dir))?.installedModels).toContain('proofreader@2026.6.3.1603');
    // An auxiliary asset is never the active model, and the version is the folder that has the files.
    const aux = await mkdtemp(path.join(os.tmpdir(), 'wae-aux-'));
    await mkdir(path.join(aux, 'OptGuideManifestModel', 'ddd', '2026.6.3.1603'), { recursive: true });
    await writeFile(path.join(aux, 'OptGuideManifestModel', 'ddd', '2026.6.3.1603', 'weights.bin'), 'x');
    await writeFile(path.join(aux, 'Local State'), JSON.stringify({ optimization_guide: { model_execution: { manifest_asset_ledger: { ddd: { asset_id: 'proofreader_small_expert_model_component', requested_version: '2026.11.3.1140' } } } } }));
    const auxOnly = await builtInModelVersions(aux);
    expect(auxOnly?.baseModel).toBeUndefined();
    expect(auxOnly?.onDeviceModel).toBeUndefined();
    expect(auxOnly?.['asset:proofreader_small_expert_model_component']).toBe('2026.11.3.1140');
    expect(auxOnly?.installedModels).toBe('proofreader_small_expert_model@2026.6.3.1603');
    // A manifestless language model reports the version of the folder that has its files.
    const lm = await mkdtemp(path.join(os.tmpdir(), 'wae-lm-'));
    await mkdir(path.join(lm, 'OptGuideManifestModel', 'eee', '2026.6.3.1603'), { recursive: true });
    await writeFile(path.join(lm, 'OptGuideManifestModel', 'eee', '2026.6.3.1603', 'weights.bin'), 'x');
    await writeFile(path.join(lm, 'Local State'), JSON.stringify({ optimization_guide: { model_execution: { manifest_asset_ledger: { eee: { asset_id: 'gemma4_component', requested_version: '2026.11.3.1140' } } } } }));
    const found = await builtInModelVersions(lm);
    expect(found).toMatchObject({ onDeviceModel: '2026.6.3.1603', baseModel: 'gemma4', 'asset:gemma4_component': '2026.11.3.1140' });
  });

  it('tracks TranslateKit versions without picking up Gemini Nano', async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { translatorModelVersions } = await import('web-ai-evals');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-translate-'));
    await mkdir(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.8.1141'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.8.1141', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'v3Nano', version: '2025.06.30.1229' } }));
    // Without TranslateKit directories, returns undefined rather than falling back to v3Nano.
    expect(await translatorModelVersions(dir)).toBeUndefined();
    await mkdir(path.join(dir, 'TranslateKit', '2025.11.24.0'), { recursive: true });
    await mkdir(path.join(dir, 'TranslateKitDeEn', '2024.10.8.1'), { recursive: true });
    expect(await translatorModelVersions(dir)).toEqual({
      translateKit: '2025.11.24.0',
      baseModel: 'TranslateKit',
      'pack:TranslateKitDeEn': '2024.10.8.1',
    });
    // Current Chrome layout: TranslateKit/lib/<version> and TranslateKit/models/<pair>/<version>.
    const modern = await mkdtemp(path.join(os.tmpdir(), 'wae-translate-modern-'));
    await mkdir(path.join(modern, 'TranslateKit', 'lib', '2025.11.24.0'), { recursive: true });
    await mkdir(path.join(modern, 'TranslateKit', 'models', 'de_en', '2024.10.8.1'), { recursive: true });
    expect(await translatorModelVersions(modern)).toEqual({
      translateKit: '2025.11.24.0',
      baseModel: 'TranslateKit',
      'pack:de_en': '2024.10.8.1',
    });
    // Edge layout: EdgeTranslateKitLanguagePack/<pack>/<version>.
    const edgeTr = await mkdtemp(path.join(os.tmpdir(), 'wae-translate-edge-'));
    await mkdir(path.join(edgeTr, 'EdgeTranslateKitLanguagePack', 'en-af', '2026.11.24.1'), { recursive: true });
    expect(await translatorModelVersions(edgeTr)).toEqual({
      translateKit: '2026.11.24.1',
      baseModel: 'EdgeTranslateKit',
      'pack:en-af': '2026.11.24.1',
    });
  });

  it('reads Edge Aion Instruct manifests and prefers the ledger-requested Nano component', async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { builtInModelVersions, decisionModelVersions } = await import('web-ai-evals');

    const edge = await mkdtemp(path.join(os.tmpdir(), 'wae-edge-'));
    await mkdir(path.join(edge, 'EdgeLLMOnDeviceModel', 'eafb', '2026.10.2.1'), { recursive: true });
    await writeFile(
      path.join(edge, 'EdgeLLMOnDeviceModel', 'eafb', '2026.10.2.1', 'manifest.json'),
      JSON.stringify({ BaseModelSpec: { name: 'Aion-1.1-Instruct', version: '2026.10.2.1', type: 'webgpu' } }),
    );
    await mkdir(path.join(edge, 'EdgeLLMRuntime', '2026.11.10.1'), { recursive: true });
    await mkdir(path.join(edge, 'EdgeOptimizationGuideModelsManifest', '2026.12.1.1'), { recursive: true });
    await writeFile(
      path.join(edge, 'Local State'),
      JSON.stringify({ optimization_guide: { model_execution: { manifest_asset_ledger: { eafb: { asset_id: 'edge_base_model', requested_version: '2026.10.2.1' } } } } }),
    );
    expect(await builtInModelVersions(edge)).toMatchObject({
      baseModel: 'Aion-1.1-Instruct',
      baseModelVersion: '2026.10.2.1',
      onDeviceModel: '2026.10.2.1',
      activeAsset: 'edge_base_model',
      llmRuntime: '2026.11.10.1',
      modelsManifest: '2026.12.1.1',
    });

    // Leftover newer CPU Nano folder must not shadow the active GPU Nano requested in Local State.
    const chrome = await mkdtemp(path.join(os.tmpdir(), 'wae-nano-'));
    await mkdir(path.join(chrome, 'OptGuideOnDeviceModel', '2025.8.8.1141'), { recursive: true });
    await writeFile(path.join(chrome, 'OptGuideOnDeviceModel', '2025.8.8.1141', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'v3Nano', version: '2025.06.30.1229' } }));
    await mkdir(path.join(chrome, 'OptGuideOnDeviceModel', '2025.8.21.1028'), { recursive: true });
    await writeFile(path.join(chrome, 'OptGuideOnDeviceModel', '2025.8.21.1028', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'v3Nano', version: '2025.08.14.1358' } }));
    await writeFile(
      path.join(chrome, 'Local State'),
      JSON.stringify({ optimization_guide: { model_execution: { manifest_asset_ledger: { n1: { asset_id: 'nano_v3_gpu_component', requested_version: '2025.8.8.1141' } } } } }),
    );
    expect(await builtInModelVersions(chrome)).toMatchObject({
      baseModel: 'v3Nano',
      baseModelVersion: '2025.06.30.1229',
      onDeviceModel: '2025.8.8.1141',
      activeAsset: 'nano_v3_gpu_component',
    });

    // Chrome AIEmbeddings component for EmbeddingGemma 300M.
    await mkdir(path.join(chrome, 'AIEmbeddings', '2026.5.19.1005'), { recursive: true });
    await writeFile(
      path.join(chrome, 'AIEmbeddings', '2026.5.19.1005', 'manifest.json'),
      JSON.stringify({ name: 'Chrome Component - On Device EmbeddingGemma 300M', version: '2026.5.19.1005' }),
    );
    expect(await decisionModelVersions(chrome, { backend: 'embedding-gemma-v1' })).toMatchObject({
      aiEmbeddings: '2026.5.19.1005',
      onDeviceModel: '2026.5.19.1005',
      baseModel: 'EmbeddingGemma 300M',
    });
  });

  it('tracks DecisionModel versions for language-model and embedding backends separately', async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { decisionModelVersions } = await import('web-ai-evals');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-decision-'));
    await mkdir(path.join(dir, 'OptimizationGuideModelsManifest', '1.20261112.1'), { recursive: true });
    await mkdir(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.8.1141'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideOnDeviceModel', '2025.8.8.1141', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'v3Nano', version: '2025.06.30.1229' } }));
    await mkdir(path.join(dir, 'OptGuideManifestModel', 'emb1', '2026.9.1.100'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideManifestModel', 'emb1', '2026.9.1.100', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'embedding-gemma-v1', version: '2026.08.01.0000' } }));
    await writeFile(
      path.join(dir, 'Local State'),
      JSON.stringify({
        optimization_guide: {
          model_execution: {
            manifest_asset_ledger: {
              nano1: { asset_id: 'nano_v3_gpu_component', requested_version: '2025.8.8.1141' },
              emb1: { asset_id: 'embedding_gemma_v1_component', requested_version: '2026.9.1.100' },
            },
          },
        },
      }),
    );

    // language-model backend delegates to the foundational on-device model.
    expect(await decisionModelVersions(dir, { backend: 'language-model' })).toMatchObject({
      baseModel: 'v3Nano',
      onDeviceModel: '2025.8.8.1141',
    });

    // embedding-gemma-v1 tracks the embedding asset and modelsManifest, never v3Nano.
    const emb = await decisionModelVersions(dir, { backend: 'embedding-gemma-v1' });
    expect(emb).toMatchObject({
      modelsManifest: '1.20261112.1',
      baseModel: 'embedding-gemma-v1',
      baseModelVersion: '2026.08.01.0000',
      onDeviceModel: '2026.9.1.100',
      activeAsset: 'embedding_gemma_v1_component',
    });
    expect(emb?.['asset:nano_v3_gpu_component']).toBeUndefined();

    // Without an embedding entry in the ledger, still never falls back to v3Nano.
    const noEmb = await mkdtemp(path.join(os.tmpdir(), 'wae-decision-noemb-'));
    await mkdir(path.join(noEmb, 'OptimizationGuideModelsManifest', '1.20261112.1'), { recursive: true });
    await mkdir(path.join(noEmb, 'OptGuideOnDeviceModel', '2025.8.8.1141'), { recursive: true });
    await writeFile(path.join(noEmb, 'OptGuideOnDeviceModel', '2025.8.8.1141', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'v3Nano', version: '2025.06.30.1229' } }));
    const minimal = await decisionModelVersions(noEmb, { backend: 'embedding-gemma-v1' });
    expect(minimal).toEqual({ modelsManifest: '1.20261112.1' });

    // An uninstalled ledger entry (no files on disk) is recorded under asset: only, never as onDeviceModel.
    const uninstalled = await mkdtemp(path.join(os.tmpdir(), 'wae-decision-uninstalled-'));
    await writeFile(
      path.join(uninstalled, 'Local State'),
      JSON.stringify({
        optimization_guide: {
          model_execution: {
            manifest_asset_ledger: {
              emb1: { asset_id: 'embedding_gemma_v1_component', requested_version: '2026.9.1.100' },
            },
          },
        },
      }),
    );
    const notOnDisk = await decisionModelVersions(uninstalled, { backend: 'embedding-gemma-v1' });
    expect(notOnDisk).toEqual({ 'asset:embedding_gemma_v1_component': '2026.9.1.100' });
    expect(notOnDisk?.onDeviceModel).toBeUndefined();

    // Multiple installed embedding assets without a matching backend stay ambiguous (installedModels only).
    await mkdir(path.join(dir, 'OptGuideManifestModel', 'emb2', '2026.10.1.200'), { recursive: true });
    await writeFile(path.join(dir, 'OptGuideManifestModel', 'emb2', '2026.10.1.200', 'manifest.json'), JSON.stringify({ BaseModelSpec: { name: 'embedding-gemma-v2', version: '2026.09.01.0000' } }));
    const ls = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(dir, 'Local State'), 'utf8'));
    ls.optimization_guide.model_execution.manifest_asset_ledger.emb2 = { asset_id: 'embedding_gemma_v2_component', requested_version: '2026.10.1.200' };
    await writeFile(path.join(dir, 'Local State'), JSON.stringify(ls));
    const ambiguous = await decisionModelVersions(dir);
    expect(ambiguous?.onDeviceModel).toBeUndefined();
    expect(ambiguous?.installedModels).toContain('embedding-gemma-v1@2026.9.1.100');
    expect(ambiguous?.installedModels).toContain('embedding-gemma-v2@2026.10.1.200');
    // Naming the backend disambiguates back to the matching asset.
    expect(await decisionModelVersions(dir, { backend: 'embedding-gemma-v2' })).toMatchObject({
      onDeviceModel: '2026.10.1.200',
      activeAsset: 'embedding_gemma_v2_component',
    });
  });
});

describe('changed outputs', () => {
  it('are counted against the examples compared, not every repeat', async () => {
    const { renderDiffMarkdown } = await import('web-ai-evals/report');
    const twice = (output: string, accuracy: number) => {
      const c = cell('chrome', '154', 'v1', accuracy, 100, output);
      c.results.push({ ...c.results[0], repeat: 2 });
      c.summary.total = c.summary.ok = 2;
      return c;
    };
    const md = renderDiffMarkdown(diffRuns(run('a', [twice('positive', 1)]), run('b', [twice('negative', 0)])));
    expect(md).toContain('outputs changed: 1/1');
    // A cell whose outputs changed is listed even when no score moved.
    const same = renderDiffMarkdown(diffRuns(run('a', [twice('positive', 1)]), run('b', [twice('Positive!', 1)])));
    expect(same).toContain('outputs changed: 1/1');
  });
});

describe('report charts', () => {
  it('numbers the scatter by score, colors it by family and zooms the score axis to the data', () => {
    const a = cell('chrome', '154', 'v1', 0.9, 100);
    a.key = 'sentiment/nano/chrome';
    a.backend = { id: 'nano', kind: 'prompt-api' };
    a.summary.scores.accuracy = 0.91;
    const b = cell('chrome', '154', 'v1', 0.9, 300);
    b.key = 'sentiment/qwen/chrome';
    b.backend = { id: 'qwen', kind: 'webllm' };
    b.summary.scores.accuracy = 0.88;
    const html = renderReport([run('a', [b, a])]);
    // 1 is the best score, whatever the cell order.
    expect(html).toMatch(/<ol class="ranked"><li><span class="n" style="background:var\(--s1\)[^>]*>1<\/span>nano/);
    expect(html).toContain('built-in AI (browser API)');
    expect(html).toContain('in-page model (WebLLM, Transformers.js)');
    expect(html).toContain('axis is zoomed to');
    expect(html).not.toMatch(/>1\.00<\/text>/);
  });


  it('draws the browser vs reference chart only when there are parity pairs', () => {
    const native = cell('node', '24', 'v1', 1, 100);
    native.key = 'sentiment/qwen-native/node';
    native.backend = { id: 'qwen-native', kind: 'transformers' };
    const wasm = cell('chrome', '154', 'v1', 1, 100);
    wasm.key = 'sentiment/qwen-wasm/chrome';
    wasm.backend = { id: 'qwen-wasm', kind: 'transformers', reference: 'qwen-native' };
    const html = renderReport([run('a', [wasm, native])]);
    expect(html).toContain('aria-label="accuracy of each browser run next to its reference run"');
    expect(html).toContain('100.0% same');
    expect(html).not.toContain('>flagged</text>');
    // A browser run that fails where the reference succeeds is flagged.
    const broken = structuredClone(wasm);
    broken.results[0] = { ...broken.results[0], status: 'error', output: undefined, scores: { accuracy: 0 } };
    const flagged = renderReport([run('a', [broken, native])]);
    expect(flagged).toContain('>flagged</text>');
    // It has no score to place: the reference ring stands alone, with no line to a 0.
    expect(flagged).toContain('browser run failed');
    expect(flagged).not.toMatch(/<line class="link/);
    // A browser run whose only success is on an example the reference failed still has a score.
    const swapped = structuredClone(broken);
    const ref = structuredClone(native);
    swapped.results.push({ ...wasm.results[0], exampleId: 'e2' });
    ref.results.push({ ...native.results[0], exampleId: 'e2', status: 'error', output: undefined, scores: { accuracy: 0 } });
    const partial = renderReport([run('a', [swapped, ref])]);
    expect(partial).not.toContain('browser run failed');
    expect(partial).toMatch(/<line class="link/);
    expect(renderReport([run('a', [cell('chrome', '154', 'v1', 1, 100)])])).not.toContain('next to its reference run');
  });

  it('draws a reliability chart for Decisions API cells with known expected answers', async () => {
    const { calibrationBins, decisionConfidences } = await import('web-ai-evals/scorers');
    const c = cell('chrome', '158', 'v1', 1, 100);
    c.key = 'sentiment/decisions/chrome';
    c.backend = { id: 'decisions', kind: 'decision' };
    const answer = (exampleId: string, label: string, confidence: number) => ({
      ...c.results[0],
      exampleId,
      output: label,
      extra: { decision: { label: { label, confidence, probabilities: { [label]: confidence, [label === 'positive' ? 'negative' : 'positive']: 1 - confidence } } } },
    });
    // Two answers in (0.9, 1], one of them right; one in (0.6, 0.7], right.
    c.results = [answer('e1', 'positive', 0.95), answer('e2', 'positive', 0.92), answer('e3', 'negative', 0.65)];
    const examples = [
      { id: 'e1', input: 'a', expected: 'positive' },
      { id: 'e2', input: 'b', expected: 'negative' },
      { id: 'e3', input: 'c', expected: 'negative' },
    ];
    const points = decisionConfidences(
      c.results.map((r, i) => ({ example: { ...examples[i], expected: { label: examples[i].expected } }, output: r.output, extra: r.extra })),
      [{ id: 'label', type: 'choice', prompt: '', options: [{ label: 'positive' }, { label: 'negative' }] }],
    );
    const bins = calibrationBins(points);
    expect(bins).toHaveLength(10);
    expect(bins[9]).toMatchObject({ n: 2, accuracy: 0.5 });
    expect(bins[9].confidence).toBeCloseTo(0.935);
    expect(bins[6]).toMatchObject({ n: 1, accuracy: 1, confidence: 0.65 });
    expect(bins.filter((b) => b.n === 0)).toHaveLength(8);

    const html = renderReport([run('a', [c])], { examples: { abc: examples } });
    expect(html).toContain('<h3>Calibration</h3>');
    expect(html).toContain('role="img" aria-label="Calibration');
    expect(html).toContain('2 answers of 3');
    expect(html).toContain('confidence 0.6–0.7 (mean 0.650)');
    // ECE: (2/3)·|0.5 − 0.935| + (1/3)·|1 − 0.65| ≈ 0.407
    expect(html).toContain('ECE 0.407');
    // Without the dataset, or for other backends, there is nothing to plot.
    expect(renderReport([run('a', [c])])).not.toContain('<h3>Calibration</h3>');
    expect(renderReport([run('a', [cell('chrome', '154', 'v1', 1, 100)])], { examples: { abc: examples } })).not.toContain('<h3>Calibration</h3>');
    // Confidence 0 belongs to the first bin rather than being dropped.
    expect(calibrationBins([{ confidence: 0, correct: false }])[0].n).toBe(1);
  });

  it('renders 95% CI whiskers, vs best paired CIs, and diff CIs', () => {
    const mk = (id: string, scores: number[]) => {
      const c = cell('chrome', '160', 'v1', scores.reduce((a, b) => a + b, 0) / scores.length, 100);
      c.key = `sentiment/${id}/chrome`;
      c.backend = { id, kind: 'prompt-api' };
      c.dataset.examples = scores.length;
      c.results = scores.map((s, i) => ({
        exampleId: `e${i}`,
        phase: i === 0 ? ('cold' as const) : ('warm' as const),
        repeat: 1,
        status: 'ok' as const,
        output: s ? 'positive' : 'negative',
        attempts: 1,
        timings: { totalMs: 100, ttftMs: 80 },
        scores: { accuracy: s },
      }));
      c.summary.total = c.summary.ok = scores.length;
      return c;
    };
    const top = mk('top', [1, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
    const close = mk('close', [1, 1, 1, 1, 1, 1, 1, 1, 0, 1]);
    const low = mk('low', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const html = renderReport([run('a', [top, close, low])]);
    expect(html).toContain('class="whisker"');
    expect(html).toContain('vs best');
    expect(html).toContain('· tie');
    expect(html).toContain('95% CI (wilson, n=10)');
    expect(renderMarkdown([run('a', [top, close])])).toContain('| 95% CI |');

    const d = diffRuns(run('a', [top]), run('b', [{ ...low, key: top.key, backend: top.backend }]));
    expect(d.cells[0].scores[0].significant).toBe(true);
    expect(renderDiff(d)).toContain('excludes 0');

    // With a cloud cell present, compare against best local and show the Cost column.
    const cloud = mk('gemini-helium', [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
    cloud.key = 'sentiment/gemini-helium/cloud';
    cloud.backend = { id: 'gemini-helium', kind: 'cloud', runtime: 'cloud', model: 'gemini-helium' };
    cloud.environment.browser = { ...cloud.environment.browser, id: 'cloud', name: 'Cloud API', version: 'gemini' };
    cloud.results = cloud.results.map((r) => ({ ...r, extra: { costUsd: 0.003 } }));
    const withCloud = renderReport([run('a', [top, close, cloud])]);
    expect(withCloud).toContain('vs best local');
    expect(withCloud).toContain('<strong>best local</strong>');
    expect(withCloud).toContain('$0.03');
    expect(renderMarkdown([run('a', [top, cloud])])).toContain('| Cost |');
  });
});
