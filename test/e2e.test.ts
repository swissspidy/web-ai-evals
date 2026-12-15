import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classification } from 'web-ai-evals/scorers';
import { resolveConfig, runEvals, type RunFile } from 'web-ai-evals';

/**
 * End-to-end: the real runner, server, page runtime and Playwright Chromium
 * (headless), with the deterministic mock backend. Set WAE_CHROMIUM_EXECUTABLE
 * when Playwright's bundled browser is not installed at the expected path.
 */
describe('runner e2e (mock backend)', () => {
  it('runs a suite, handles errors, timeouts and unavailability, and writes a run file', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-e2e-'));
    const config = resolveConfig(
      {
        name: 'e2e',
        browsers: [{ id: 'chromium', channel: 'chromium', headless: true, proxy: false }],
        backends: [
          { id: 'mock', kind: 'mock', options: { delayMs: 1, failOn: ['s002'], hangOn: ['s003'], stopOn: ['s005'] } },
          { id: 'off', kind: 'mock', options: { unavailable: true } },
        ],
        suites: [
          {
            id: 'sentiment',
            dataset: path.resolve('suites/sentiment/data.jsonl'),
            limit: 6,
            task: { type: 'classify', labels: ['positive', 'negative', 'neutral'] },
            scorers: [classification()],
          },
        ],
        run: { outDir: dir, profilesDir: path.join(dir, 'profiles'), port: 0, timeoutMs: 1500, retries: 1 },
      },
      process.cwd(),
    );
    const { run, file } = await runEvals(config, { log: () => {} });
    const saved = JSON.parse(await readFile(file, 'utf8')) as RunFile;
    expect(saved.runId).toBe(run.runId);
    expect(run.cells.map((c) => c.key)).toEqual(['sentiment/mock/chromium', 'sentiment/off/chromium']);

    const mock = run.cells[0];
    expect(mock.load.status).toBe('ok');
    expect(mock.summary.total).toBe(6);
    const byId = Object.fromEntries(mock.results.map((r) => [r.exampleId, r]));
    expect(byId.s001.status).toBe('ok');
    expect(byId.s001.phase).toBe('cold');
    expect(byId.s004.phase).toBe('warm');
    expect(byId.s001.timings.ttftMs).toBeGreaterThanOrEqual(0);
    expect(byId.s002).toMatchObject({ status: 'error', attempts: 2 });
    expect(byId.s003).toMatchObject({ status: 'timeout', attempts: 2 });
    // Examples after a timeout still run.
    expect(byId.s004.status).toBe('ok');
    // A backend that answers an abort by resolving with partial output still timed out.
    expect(byId.s005).toMatchObject({ status: 'timeout', output: 'partial ' });
    expect(byId.s006.status).toBe('ok');
    expect(mock.environment.browser.version).toMatch(/^\d+\./);
    expect(mock.environment.crossOriginIsolated).toBe(true);
    expect(mock.summary.errors).toBe(1);
    expect(mock.summary.timeouts).toBe(2);

    const off = run.cells[1];
    expect(off.load.status).toBe('unavailable');
    expect(off.summary.unavailable).toBe(6);
    expect(off.summary.scores).toEqual({});
  });
});

describe('session load retries (mock backend)', () => {
  it('retries a load that fails while the model is still installing, and not other failures', async () => {
    const { BrowserSession } = await import('web-ai-evals');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-retry-'));
    const session = await BrowserSession.open({
      browser: { id: 'chromium', channel: 'chromium', headless: true, proxy: false },
      profilesDir: dir,
      port: 0,
    });
    try {
      const task = { type: 'translate' as const, sourceLanguage: 'en', targetLanguage: 'de' };
      const pageBefore = session.page;
      const installing = await session.load(
        { id: 'installing', kind: 'mock', options: { failLoads: 2, loadError: 'NotSupportedError: Unable to create translator for the given source and target language.' } },
        task,
        { installRetryMs: 50 },
      );
      expect(installing.status).toBe('ok');
      const broken = await session.load({ id: 'broken', kind: 'mock', options: { failLoads: 5, loadError: 'something else' } }, task, { installRetryMs: 50 });
      expect(broken).toMatchObject({ status: 'error', error: 'Error: something else' });
      // A successful lightweight load reuses the page; the load after a failure gets a fresh page
      // so an exhausted Wasm heap (e.g. ONNX Runtime Web std::bad_alloc) cannot spill into it.
      expect(session.page).toBe(pageBefore);
      const recovered = await session.load({ id: 'recovered', kind: 'mock' }, task);
      expect(recovered.status).toBe('ok');
      expect(session.page).not.toBe(pageBefore);
      expect(pageBefore.isClosed()).toBe(true);
      const pageAfterRecovery = session.page;
      // An in-page runtime (transformers/webllm) also gets a fresh page on the following load.
      await session.page.evaluate(() => {
        const wae = (window as unknown as { __wae: Record<string, unknown> }).__wae;
        wae.availability = async () => ({ availability: 'available' });
        wae.armLoad = () => {};
        wae.awaitLoad = async () => ({ status: 'ok', loadMs: 1, model: { model: 'stub' } });
      });
      const inPage = await session.load({ id: 'tjs-stub', kind: 'transformers', model: 'stub', device: 'wasm' }, task);
      expect(inPage.status).toBe('ok');
      expect(session.page).toBe(pageAfterRecovery);
      const afterInPage = await session.load({ id: 'after-tjs', kind: 'mock' }, task);
      expect(afterInPage.status).toBe('ok');
      expect(session.page).not.toBe(pageAfterRecovery);
      expect(pageAfterRecovery.isClosed()).toBe(true);
      // Task support comes from the page's adapters, without touching a model.
      expect(await session.supports([['mock', 'translate'], ['translator', 'summarize'], ['decision', 'decide']])).toEqual([true, false, true]);

      // Profile with Gemini Nano + TranslateKit: translator must not be labeled as v3Nano,
      // while DecisionModel tracks language-model vs embedding backends separately.
      const { mkdir, writeFile } = await import('node:fs/promises');
      const profile = session.browser.profileDir;
      await mkdir(path.join(profile, 'OptGuideOnDeviceModel', '2025.8.8.1141'), { recursive: true });
      await writeFile(
        path.join(profile, 'OptGuideOnDeviceModel', '2025.8.8.1141', 'manifest.json'),
        JSON.stringify({ BaseModelSpec: { name: 'v3Nano', version: '2025.06.30.1229' } }),
      );
      await mkdir(path.join(profile, 'OptimizationGuideModelsManifest', '1.20261112.1'), { recursive: true });
      await mkdir(path.join(profile, 'TranslateKit', '2025.11.24.0'), { recursive: true });

      const trEnv = await session.environment({ id: 'chrome-translator', kind: 'translator' });
      expect(trEnv.backend.model).toBe('TranslateKit');
      expect(trEnv.backend.modelVersion).toBe('2025.11.24.0');

      const decLmEnv = await session.environment(
        { id: 'decisions-language-model', kind: 'decision', options: { backend: 'language-model' } },
        { model: 'DecisionModel (language-model)' },
      );
      expect(decLmEnv.backend.model).toBe('DecisionModel (language-model)');
      expect(decLmEnv.backend.modelVersion).toBe('2025.06.30.1229 (component 2025.8.8.1141)');

      const decEmbEnv = await session.environment(
        { id: 'decisions-embedding-gemma-v1', kind: 'decision', options: { backend: 'embedding-gemma-v1' } },
        { model: 'DecisionModel (embedding-gemma-v1)' },
      );
      expect(decEmbEnv.backend.model).toBe('DecisionModel (embedding-gemma-v1)');
      expect(decEmbEnv.backend.modelVersion).toBeUndefined();
      expect(decEmbEnv.backend.details?.builtInComponents).toEqual({ modelsManifest: '1.20261112.1' });

      // options.create.devTrialBackend overrides options.backend (matching decision adapter schemaFor).
      const decCreateLm = await session.environment(
        { id: 'decisions-create-lm', kind: 'decision', options: { create: { devTrialBackend: 'language-model' } } },
        { model: 'DecisionModel (language-model)' },
      );
      expect(decCreateLm.backend.modelVersion).toBe('2025.06.30.1229 (component 2025.8.8.1141)');
      const decCreateEmb = await session.environment(
        { id: 'decisions-create-emb', kind: 'decision', options: { backend: 'language-model', create: { devTrialBackend: 'embedding-gemma-v1' } } },
        { model: 'DecisionModel (embedding-gemma-v1)' },
      );
      expect(decCreateEmb.backend.modelVersion).toBeUndefined();
      expect(decCreateEmb.backend.details?.builtInComponents).toEqual({ modelsManifest: '1.20261112.1' });
    } finally {
      await session.close();
    }
  });
});

describe('promptfoo provider (mock backend)', () => {
  it('relaunches the browser when it died between calls', async () => {
    const { default: Provider, closeAll } = await import('web-ai-evals/promptfoo');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-provider-'));
    const provider = new Provider({
      config: {
        browser: { id: 'chromium', channel: 'chromium', headless: true, proxy: false },
        backend: { kind: 'mock', options: { output: 'positive' } },
        profilesDir: dir,
        port: 0,
        idleCloseMs: 60_000,
      },
    });
    try {
      expect((await provider.callApi('one')).output).toBe('positive');
      const shared = (provider as unknown as { shared(): { session: Promise<{ browser: { context: { close(): Promise<void> } }; alive: boolean }> } }).shared();
      const session = await shared.session;
      await session.browser.context.close();
      expect(session.alive).toBe(false);
      expect(await provider.callApi('two')).toMatchObject({ output: 'positive', metadata: { loadMs: expect.any(Number) } });
    } finally {
      await closeAll();
    }
  });
});
