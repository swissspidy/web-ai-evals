import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  backend,
  compareVersions,
  computeParity,
  freshness,
  initProject,
  NativeSession,
  latestChromeVersions,
  loadSuite,
  mergeRuns,
  resolveConfig,
  runEvals,
  STARTER_CONFIG,
  withNativeReference,
  type CellResult,
  type EvalConfig,
} from 'web-ai-evals';
import { renderMarkdown, renderReport } from 'web-ai-evals/report';
import { classification } from 'web-ai-evals/scorers';
import { allSuites, sentiment } from 'web-ai-evals/suites';

describe('backend helpers', () => {
  it('build specs with derived ids', () => {
    expect(backend.promptApi()).toEqual({ id: 'prompt-api', kind: 'prompt-api' });
    expect(backend.summarizer({ create: { type: 'key-points' }, browsers: ['chrome'] })).toEqual({
      id: 'summarizer',
      kind: 'summarizer',
      options: { create: { type: 'key-points' } },
      browsers: ['chrome'],
    });
    expect(backend.transformers('onnx-community/gemma-3-1b-it-ONNX-GQA', { dtype: 'q4f16' })).toMatchObject({
      id: 'gemma-3-1b-it-webgpu',
      kind: 'transformers',
      device: 'webgpu',
      dtype: 'q4f16',
    });
    expect(backend.webllm('gemma3-1b-it-q4f16_1-MLC').id).toBe('gemma3-1b-it-q4f16_1-webllm');
    expect(backend.transformers('org/m', { runtime: 'node' })).toMatchObject({ id: 'm-native', device: 'cpu', runtime: 'node' });
  });

  it('pairs a browser backend with a native reference', () => {
    const [browser, native] = withNativeReference(backend.transformers('org/m', { device: 'wasm', browsers: ['chrome'] }));
    expect(browser).toMatchObject({ id: 'm-wasm', reference: 'm-native', browsers: ['chrome'] });
    expect(native).toMatchObject({ id: 'm-native', runtime: 'node', device: 'cpu', dtype: 'q4' });
    expect(native.browsers).toBeUndefined();
    expect(() => withNativeReference(backend.promptApi())).toThrow(/no native runtime/);
  });

  it('keeps browser-only device overrides off the native reference, and the mock keeps its browser filter', () => {
    const [browser, native] = withNativeReference(backend.transformers('org/m', { pipelineOptions: { device: 'wasm', revision: 'main' } }));
    expect(browser.options).toEqual({ pipelineOptions: { device: 'wasm', revision: 'main' } });
    expect(native.options).toEqual({ pipelineOptions: { revision: 'main' } });
    expect(native.device).toBe('cpu');
    expect(backend.mock({ browsers: ['chrome'] }).browsers).toEqual(['chrome']);
  });
});

describe('config', () => {
  it('defaults to Chrome Stable and validates references and native kinds', () => {
    const suites = [{ ...sentiment, limit: 1 }];
    expect(resolveConfig({ backends: [backend.promptApi()], suites }, '/').browsers).toEqual([{ id: 'chrome', channel: 'chrome' }]);
    expect(() => resolveConfig({ backends: [{ ...backend.mock(), reference: 'nope' }], suites }, '/')).toThrow(/unknown reference/);
    expect(() => resolveConfig({ backends: [{ ...backend.promptApi(), runtime: 'node' }], suites }, '/')).toThrow(/runtime "node"/);
  });

  it('accepts inline datasets', async () => {
    const loaded = await loadSuite(
      {
        id: 'inline',
        dataset: [
          { id: 'a', input: 'I love it', expected: 'positive' },
          { id: 'b', input: 'I hate it', expected: 'negative' },
        ],
        task: { type: 'classify', labels: ['positive', 'negative'] },
        scorers: [classification()],
      },
      '/',
    );
    expect(loaded.examples.map((e) => e.id)).toEqual(['a', 'b']);
    expect(loaded.ref.path).toBeUndefined();
    expect(loaded.ref.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ships the example suites with their data', async () => {
    expect(allSuites.map((s) => s.id)).toEqual(['sentiment', 'summarization', 'extraction', 'translation']);
    const loaded = await loadSuite(sentiment, '/', 3);
    expect(loaded.examples).toHaveLength(3);
  });

  it('init names the config in its next steps unless discovery would find it', async () => {
    const cli = path.resolve('packages/web-ai-evals/dist/runner/cli.js');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-init-cli-'));
    const init = (...args: string[]) => execFileSync(process.execPath, [cli, 'init', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const run = (...args: string[]) => {
      try {
        init(...args);
        return '';
      } catch (err) {
        return String((err as { stderr?: string }).stderr);
      }
    };
    // init prints to stderr, so read it from a successful run through spawnSync instead.
    const stderr = (...args: string[]) => spawnSync(process.execPath, [cli, 'init', ...args], { cwd: dir, encoding: 'utf8' }).stderr;
    expect(stderr('--out', 'evals.config.ts')).not.toContain('--config');
    // A second config next to the first is not what discovery picks.
    expect(stderr('--out', 'evals.config.mts')).toContain('--config evals.config.mts');
    expect(stderr('--out', 'my $HOME.mts')).toContain(`--config 'my $HOME.mts'`);
    expect(run('--out', 'evals.config.ts')).toContain('already exists');
  });

  it('passes per-component device and dtype maps through to Transformers.js', async () => {
    const { effectiveTransformersOptions } = await import('../packages/web-ai-evals/dist/backends/transformers.js');
    const dtype = { embed_tokens: 'fp16', decoder_model_merged: 'q4' };
    expect(effectiveTransformersOptions(backend.transformers('org/m', { pipelineOptions: { dtype } }), { device: 'webgpu' })).toEqual({ device: 'webgpu', dtype });
    expect(effectiveTransformersOptions({ id: 'x', kind: 'transformers', model: 'org/m', device: 'auto' }, { device: 'webgpu' }).device).toBe('auto');
  });

  it('init writes a starter config once', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-init-'));
    const file = await initProject(dir);
    expect(await readFile(file, 'utf8')).toBe(STARTER_CONFIG);
    await expect(initProject(dir)).rejects.toThrow(/already exists/);
  });

  it('asks what to evaluate and writes a config that loads', async () => {
    const { promptInitChoices, renderInitConfig, DEFAULT_INIT_CHOICES } = await import('web-ai-evals');
    const answers = (list: string[]) => ({ ask: async () => list.shift() ?? '' });
    // Enter everywhere: the default starter.
    expect(await promptInitChoices(answers([]))).toEqual(DEFAULT_INIT_CHOICES);
    expect(renderInitConfig(DEFAULT_INIT_CHOICES)).toBe(STARTER_CONFIG);
    // Prompt API + Decisions API, Transformers.js with a native reference, sentiment + triage, Stable and Canary, no GPU.
    const choices = await promptInitChoices(answers(['1,4', '2', '1 5', '1,3', 'n']));
    expect(choices).toEqual({ builtIn: ['prompt-api', 'decisions'], openWeight: 'transformers-wasm', channels: ['chrome', 'chrome-canary'], forceCpu: true, suites: ['sentiment', 'triage'] });
    const text = renderInitConfig(choices);
    expect(text).toContain("{ id: 'chrome-canary', channel: 'chrome-canary', presets: ['force-cpu', 'decisions'] }");
    expect(text).toContain('backend.decisionModel()');
    expect(text).toContain("...withNativeReference(backend.transformers('onnx-community/Qwen3-0.6B-ONNX'");
    expect(text).toContain('{ ...triage, limit: 20 }');
    // Choosing the Translator API suggests the translation suite.
    expect((await promptInitChoices(answers(['3', '', '', '', '']))).suites).toEqual(['sentiment', 'summarization', 'translation']);
    // Choosing WebLLM does not tell users to install @mlc-ai/web-llm (it is bundled in the page runtime).
    const webllmText = renderInitConfig({ ...DEFAULT_INIT_CHOICES, openWeight: 'webllm' });
    expect(webllmText).toContain("backend.webllm('Qwen3-1.7B-q4f16_1-MLC')");
    expect(webllmText).not.toContain('@mlc-ai/web-llm');
    // The written config resolves.
    // Inside the repository (results/ is gitignored), so the config's `web-ai-evals` import resolves.
    const { mkdir } = await import('node:fs/promises');
    await mkdir(path.resolve('results'), { recursive: true });
    const dir = await mkdtemp(path.resolve('results', 'init-'));
    const file = await initProject(dir, 'evals.config.mts', choices);
    const { loadConfig } = await import('web-ai-evals');
    const config = await loadConfig(file);
    expect(config.backends.map((b) => b.id)).toEqual(['prompt-api', 'decisions', 'Qwen3-0.6B-wasm', 'Qwen3-0.6B-native']);
    expect(config.browsers.map((b) => b.id)).toEqual(['chrome', 'chrome-canary']);
  });
});

describe('browser freshness', () => {
  const releases = (list: Array<[string, number]>) =>
    (async () => new Response(JSON.stringify({ releases: list.map(([version, fraction]) => ({ version, fraction })) }))) as unknown as typeof fetch;

  it('compares versions numerically', () => {
    expect(compareVersions('158.0.8127.88', '158.0.8127.9')).toBeGreaterThan(0);
    expect(compareVersions('99.0', '100.0')).toBeLessThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
  });

  it('takes the newest fully rolled out release as the latest', async () => {
    const latest = await latestChromeVersions('chrome', {
      platform: 'mac_arm64',
      fetch: releases([
        ['159.0.8154.34', 0],
        ['159.0.8154.33', 0.005],
        ['158.0.8127.89', 1],
      ]),
    });
    expect(latest).toEqual({ latest: '158.0.8127.89', rollingOut: '159.0.8154.33' });
    expect(freshness('158.0.8127.89', latest!).status).toBe('latest');
    expect(freshness('158.0.8127.36', latest!).status).toBe('behind-patch');
    expect(freshness('154.0.7000.1', latest!).status).toBe('behind-major');
  });

  it('does not check Edge or Chromium, and survives lookup failures', async () => {
    expect(await latestChromeVersions('msedge')).toBeUndefined();
    expect(await latestChromeVersions('chromium')).toBeUndefined();
    const failing = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(await latestChromeVersions('chrome', { platform: 'linux', fetch: failing })).toBeUndefined();
  });
});

function cell(id: string, browser: string, outputs: string[], reference?: string): CellResult {
  const results = outputs.map((output, i) => ({
    exampleId: `e${i}`,
    phase: 'warm' as const,
    repeat: 1,
    status: output === '!' ? ('error' as const) : ('ok' as const),
    output: output === '!' ? undefined : output,
    attempts: 1,
    timings: { totalMs: 10 },
    scores: (output === '!' ? {} : { accuracy: output === 'positive' ? 1 : 0 }) as Record<string, number>,
  }));
  const accuracy = results.reduce((s, r) => s + (r.scores.accuracy ?? 0), 0) / results.length;
  return {
    key: `sentiment/${id}/${browser}`,
    dataset: { id: 'sentiment', sha256: 'x', examples: outputs.length },
    task: { type: 'classify' },
    backend: { id, kind: 'transformers', ...(reference ? { reference } : {}) },
    environment: {
      browser: { id: browser, name: browser, version: '1', userAgent: '', headless: true },
      os: { platform: 'linux', release: '6', arch: 'x64' },
      hardware: { cores: 4 },
      webgpu: false,
      crossOriginIsolated: false,
      backend: { kind: 'transformers' },
      flags: [],
    },
    load: { status: 'ok', availabilityBefore: { availability: 'available' }, downloaded: false },
    results,
    summary: { total: outputs.length, ok: outputs.length, errors: 0, timeouts: 0, unavailable: 0, scores: { accuracy }, aggregates: {} },
    scorers: ['accuracy'],
  };
}

describe('parity', () => {
  it('compares a browser cell with its reference', () => {
    const native = cell('m-native', 'node', ['positive', 'positive', 'negative', 'positive']);
    const wasm = cell('m-wasm', 'chrome', ['positive', 'negative', 'negative', '!'], 'm-native');
    const [p] = computeParity([wasm, native]);
    expect(p).toMatchObject({ key: wasm.key, reference: native.key, metric: 'accuracy', compared: 3, failedOnlyHere: 1, flagged: true });
    expect(p.delta).toBeCloseTo(0.25 - 0.75);
    expect(p.agreement).toBeCloseTo(2 / 3);
    expect(p.meanAbsDiff).toBeCloseTo(1 / 3);
    expect(computeParity([native])).toEqual([]);
  });

  it('only compares the same dataset contents, and prefers the reference from the same run', () => {
    const native = cell('m-native', 'node', ['positive', 'positive']);
    const wasm = cell('m-wasm', 'chrome', ['positive', 'positive'], 'm-native');
    expect(computeParity([wasm, { ...native, dataset: { ...native.dataset, sha256: 'other' } }])).toEqual([]);

    const nativeA = cell('m-native', 'node', ['positive', 'positive']);
    const nativeB = cell('m-native', 'node', ['negative', 'negative']);
    const wasmB = cell('m-wasm', 'chrome', ['negative', 'negative'], 'm-native');
    const run = new Map<CellResult, string>([
      [nativeA, 'A'],
      [nativeB, 'B'],
      [wasmB, 'B'],
    ]);
    const [p] = computeParity([nativeA, nativeB, wasmB], { runOf: (c) => run.get(c) });
    expect(p).toMatchObject({ delta: 0, agreement: 1, flagged: false });
  });

  it('compares scores over the examples both cells ran, so different limits still compare like with like', () => {
    const native = cell('m-native', 'node', ['positive', 'positive', 'negative', 'negative']);
    const wasm = cell('m-wasm', 'chrome', ['positive', 'positive'], 'm-native');
    const [p] = computeParity([wasm, native]);
    expect(p).toMatchObject({ shared: 2, score: 1, referenceScore: 1, delta: 0, flagged: false });
  });

  it('shows up in HTML and Markdown reports', () => {
    const native = cell('m-native', 'node', ['positive', 'positive']);
    const wasm = cell('m-wasm', 'chrome', ['positive', 'positive'], 'm-native');
    const run = {
      schemaVersion: 1 as const,
      runId: 'r',
      startedAt: '2026-11-30T00:00:00Z',
      finishedAt: '2026-11-30T00:00:00Z',
      tool: { name: 'web-ai-evals', version: '0' },
      host: { platform: 'linux', release: '6', arch: 'x64', cores: 4, memoryBytes: 1 },
      cells: [wasm, native],
      browsers: [{ id: 'chrome', channel: 'chrome', version: '154.0.1.1', freshness: { status: 'behind-major' as const, latest: '158.0.8127.88', checkedAt: '2026-11-30T00:00:00Z' } }],
    };
    const html = renderReport([run]);
    expect(html).toContain('Browser vs reference');
    expect(html).toContain('vs reference');
    expect(html).toContain('Older browser versions');
    const md = renderMarkdown([run]);
    expect(md).toContain('**Browser vs reference** (accuracy)');
    expect(md).toContain('| sentiment/m-wasm/chrome | sentiment/m-native/node | +0.000 | [+0.000, +0.000] | 100.0% | 0 |');
    expect(md).toContain('behind the channel');
  });
});

const hasBun = spawnSync(process.env.WAE_BUN || 'bun', ['--version']).status === 0;

describe('native session', () => {
  const task = { type: 'classify' as const, labels: ['positive', 'negative'] };

  it('kills a load that times out, so the next load starts at once', async () => {
    const session = new NativeSession();
    try {
      const slow = await session.load({ id: 'slow', kind: 'mock', runtime: 'node', options: { loadDelayMs: 5000, loadIgnoresAbort: true } }, task, { timeoutMs: 200 });
      expect(slow.status).toBe('timeout');
      const t0 = performance.now();
      const fast = await session.load({ id: 'fast', kind: 'mock', runtime: 'node' }, task, { timeoutMs: 10_000 });
      expect(fast.status).toBe('ok');
      // A fresh worker: no waiting for the 5 s load that was killed.
      expect(performance.now() - t0).toBeLessThan(3000);
    } finally {
      await session.close();
    }
  });

  it('replaces a worker blocked by a request and keeps going', async () => {
    const session = new NativeSession();
    try {
      const spec = { id: 'blocky', kind: 'mock' as const, runtime: 'node' as const, options: { delayMs: 1, blockOn: ['b'] } };
      expect((await session.load(spec, task)).status).toBe('ok');
      const request = (id: string, text: string) => ({ exampleId: id, task, input: { text, labels: task.labels } });
      // The worker's own 100 ms timer can't fire while it is blocked; the session's grace period ends it.
      const blocked = await session.run(request('b', 'positive'), { timeoutMs: 100 });
      expect(blocked).toMatchObject({ status: 'timeout' });
      expect(blocked.error).toMatch(/did not respond/);
      const next = await session.run(request('c', 'negative'), { timeoutMs: 5000 });
      expect(next).toMatchObject({ status: 'ok', output: 'negative' });
    } finally {
      await session.close();
    }
  }, 30_000);

  it('recovers when the worker process dies mid-request', async () => {
    const session = new NativeSession();
    try {
      const spec = { id: 'crashy', kind: 'mock' as const, runtime: 'node' as const, options: { delayMs: 1, exitOn: ['x'] } };
      expect((await session.load(spec, task, { timeoutMs: 10_000 })).status).toBe('ok');
      const request = (id: string, text: string) => ({ exampleId: id, task, input: { text, labels: task.labels } });
      const crashed = await session.run(request('x', 'positive'), { timeoutMs: 5000 });
      expect(crashed.status).toBe('error');
      expect(crashed.error).toMatch(/worker exited/);
      expect(await session.run(request('y', 'negative'), { timeoutMs: 5000 })).toMatchObject({ status: 'ok', output: 'negative' });
    } finally {
      await session.close();
    }
  });

  it.skipIf(!hasBun)('runs native backends in Bun', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-bun-'));
    const { run } = await runEvals(
      {
        browsers: [],
        backends: [backend.mock({ runtime: 'bun' }), backend.mock({ runtime: 'node' })],
        suites: [{ ...sentiment, limit: 3 }],
        run: { outDir: dir, port: 0 },
      },
      { log: () => {} },
    );
    expect(run.cells.map((c) => c.key)).toEqual(['sentiment/mock-native/node', 'sentiment/mock-bun/bun']);
    const bun = run.cells[1];
    expect(bun.environment.browser).toMatchObject({ id: 'bun', name: 'Bun' });
    expect(bun.environment.browser.version).toMatch(/^\d+\./);
    expect(bun.summary.ok).toBe(3);
  });
});

describe('native runtime e2e (mock backend)', () => {
  it('runs a native reference next to the browser run and without any browser', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-native-'));
    const { run } = await runEvals(
      {
        name: 'native',
        browsers: [{ id: 'chromium', channel: 'chromium', headless: true, proxy: false }],
        backends: withNativeReference(backend.mock({ options: { delayMs: 1 } })),
        suites: [{ ...sentiment, limit: 4 }],
        run: { outDir: dir, profilesDir: path.join(dir, 'profiles'), port: 0, timeoutMs: 5000, retries: 0 },
      },
      { log: () => {} },
    );
    expect(run.cells.map((c) => c.key)).toEqual(['sentiment/mock/chromium', 'sentiment/mock-native/node']);
    const native = run.cells[1];
    expect(native.environment.browser).toMatchObject({ id: 'node', name: 'Node.js' });
    expect(native.summary.ok).toBe(4);
    expect(run.browsers).toEqual([expect.objectContaining({ id: 'chromium', channel: 'chromium' })]);
    const [p] = computeParity(run.cells);
    expect(p).toMatchObject({ delta: 0, agreement: 1, compared: 4, flagged: false });

    // Only the native backend: no browser is launched.
    const nativeOnly = await runEvals(
      {
        browsers: [],
        backends: [backend.mock({ runtime: 'node' })],
        suites: [{ ...sentiment, limit: 2 }],
        run: { outDir: dir, port: 0 },
      },
      { log: () => {} },
    );
    expect(nativeOnly.run.cells.map((c) => c.key)).toEqual(['sentiment/mock-native/node']);
  });
});

describe('amending a run', () => {
  const config = (unavailable: boolean, dir: string) => ({
    browsers: [],
    backends: [backend.mock({ id: 'a', runtime: 'node' as const }), backend.mock({ id: 'b', runtime: 'node' as const, options: { unavailable } })],
    suites: [{ ...sentiment, limit: 2 }],
    run: { outDir: dir, port: 0 },
  });

  it('retries failed cells in place and keeps the others', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-amend-'));
    const first = await runEvals(config(true, dir), { log: () => {} });
    expect(first.run.cells.map((c) => [c.key, c.load.status])).toEqual([
      ['sentiment/a/node', 'ok'],
      ['sentiment/b/node', 'unavailable'],
    ]);
    const kept = first.run.cells[0].results;

    // A plain resume has nothing to do: the failed cell is there.
    const resumed = await runEvals(config(false, dir), { log: () => {}, resume: { run: structuredClone(first.run), file: first.file } });
    expect(resumed.run.cells[1].load.status).toBe('unavailable');

    // --retry runs the failed cell again; the result replaces it in the same file and place.
    const retried = await runEvals(config(false, dir), { log: () => {}, resume: { run: structuredClone(first.run), file: first.file, retry: 'failed' } });
    expect(retried.file).toBe(first.file);
    expect(retried.run.runId).toBe(first.run.runId);
    expect(retried.run.cells.map((c) => [c.key, c.load.status])).toEqual([
      ['sentiment/a/node', 'ok'],
      ['sentiment/b/node', 'ok'],
    ]);
    expect(retried.run.cells[0].results).toEqual(kept);
    expect(JSON.parse(await readFile(first.file, 'utf8')).cells[1].summary.ok).toBe(2);

    // --rerun with a filter only touches the selected cells.
    const before = retried.run.cells[1];
    const base = config(false, dir);
    const rerun = await runEvals(
      { ...base, backends: [backend.mock({ id: 'a', runtime: 'node' as const, generation: { maxTokens: 16 } }), base.backends[1]] },
      { log: () => {}, filter: { backends: ['a'] }, resume: { run: structuredClone(retried.run), file: first.file, retry: 'all' } },
    );
    expect(rerun.run.cells[1]).toEqual(before);
    expect(rerun.run.cells[0].backend.generation).toEqual({ maxTokens: 16 });
    expect(rerun.run.cells).toHaveLength(2);
  });

  it('runs cells that no longer match the config again with --retry, and only lists them without', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-stale-'));
    const first = await runEvals(config(false, dir), { log: () => {} });
    const base = config(false, dir);
    const changed = { ...base, backends: [backend.mock({ id: 'a', runtime: 'node' as const, generation: { maxTokens: 8 } }), base.backends[1]] };
    const logs: string[] = [];
    const kept = await runEvals(changed, { log: (m) => logs.push(m), resume: { run: structuredClone(first.run), file: first.file } });
    expect(kept.run.cells[0].backend.generation).toBeUndefined();
    expect(logs.join('\n')).toMatch(/1 cells no longer match the config[\s\S]*sentiment\/a\/node: the backend settings changed/);

    const retried = await runEvals(changed, { log: () => {}, resume: { run: structuredClone(first.run), file: first.file, retry: 'failed' } });
    expect(retried.run.cells[0].backend.generation).toEqual({ maxTokens: 8 });
    expect(retried.run.cells[1]).toEqual(first.run.cells[1]);

    // So do changed task settings.
    const relabeled = { ...changed, suites: [{ ...sentiment, limit: 2, task: { ...sentiment.task, system: 'Answer in one word.' } }] };
    const logs2: string[] = [];
    await runEvals(relabeled, { log: (m) => logs2.push(m), resume: { run: structuredClone(retried.run), file: first.file } });
    expect(logs2.join('\n')).toMatch(/2 cells no longer match the config[\s\S]*the task settings changed/);

    // A different number of examples (e.g. --limit) also makes a cell stale.
    const limited = await runEvals(changed, { log: () => {}, filter: { limit: 1 }, resume: { run: structuredClone(retried.run), file: first.file, retry: 'failed' } });
    expect(limited.run.cells.map((c) => c.dataset.examples)).toEqual([1, 1]);

    // Every new cell stamps its resolved prompt template so DEFAULT_PROMPTS drift is detected.
    const { DEFAULT_PROMPTS } = await import('web-ai-evals');
    expect(first.run.cells[0].task.prompt).toBe(DEFAULT_PROMPTS.classify);

    // Simulating an older stored cell with a different default prompt or no recorded prompt:
    const oldPromptRun = structuredClone(first.run);
    oldPromptRun.cells[0].task = { ...oldPromptRun.cells[0].task, prompt: 'Old prompt: {{text}}' };
    oldPromptRun.cells[1].task = { ...oldPromptRun.cells[1].task, prompt: undefined };
    const logs3: string[] = [];
    await runEvals(base, { log: (m) => logs3.push(m), resume: { run: oldPromptRun, file: first.file } });
    expect(logs3.join('\n')).toMatch(/sentiment\/a\/node: the prompt changed/);
    expect(logs3.join('\n')).toMatch(/sentiment\/b\/node: the prompt was not recorded/);

    // --retry preserves a previously usable stale cell if the retry fails to load,
    // passes the retained cell to onCell, and records a carried-forward warning in run.notes.
    const failingRetryLogs: string[] = [];
    const seenOnFailedRetry: string[] = [];
    const failedRetryStatuses: Record<string, string> = {};
    const preserved = await runEvals(
      { ...base, backends: [backend.mock({ id: 'a', runtime: 'node' as const, options: { unavailable: true } }), base.backends[1]] },
      {
        log: (m) => failingRetryLogs.push(m),
        onCell: (c) => {
          seenOnFailedRetry.push(c.key);
          failedRetryStatuses[c.key] = c.load.status;
        },
        resume: { run: structuredClone(oldPromptRun), file: first.file, retry: 'failed' },
      },
    );
    expect(preserved.run.cells[0].load.status).toBe('ok');
    expect(preserved.run.cells[0].results).toEqual(oldPromptRun.cells[0].results);
    expect(preserved.run.cells[1].task.prompt).toBe(DEFAULT_PROMPTS.classify);
    expect(seenOnFailedRetry).toEqual(['sentiment/a/node', 'sentiment/b/node']);
    expect(failedRetryStatuses).toEqual({ 'sentiment/a/node': 'ok', 'sentiment/b/node': 'ok' });
    expect(failingRetryLogs.join('\n')).toMatch(/kept previous result for sentiment\/a\/node/);
    expect(preserved.run.notes).toEqual([expect.stringMatching(/^kept previous result for sentiment\/a\/node \(retry produced no ok examples:/)]);

    // Removing backend `a` from config and resuming must keep the persisted warning
    // because freshness cannot be verified without the backend definition (even when
    // the cell's task matches the current suite).
    const taskMatchedButKept = structuredClone(preserved.run);
    taskMatchedButKept.cells[0].task = { ...taskMatchedButKept.cells[0].task, prompt: DEFAULT_PROMPTS.classify };
    const withoutA = await runEvals(
      { ...base, backends: [base.backends[1]] },
      { log: () => {}, resume: { run: taskMatchedButKept, file: first.file } },
    );
    expect(withoutA.run.notes).toEqual(preserved.run.notes);

    // A subsequent successful --retry replaces the stale cell, passes the replacement to onCell,
    // stamps the current prompt back in, and clears the carried-forward note.
    const seenOnSuccess: Array<{ key: string; prompt?: string }> = [];
    const refreshed = await runEvals(base, {
      log: () => {},
      onCell: (c) => seenOnSuccess.push({ key: c.key, prompt: c.task.prompt }),
      resume: { run: structuredClone(preserved.run), file: first.file, retry: 'failed' },
    });
    expect(seenOnSuccess).toEqual([{ key: 'sentiment/a/node', prompt: DEFAULT_PROMPTS.classify }]);
    expect(refreshed.run.cells.map((c) => c.task.prompt)).toEqual([DEFAULT_PROMPTS.classify, DEFAULT_PROMPTS.classify]);
    expect(refreshed.run.notes).toBeUndefined();
  });

  it('does not launch a browser whose cells are all there', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-skip-'));
    const cfg: EvalConfig = {
      browsers: [{ id: 'chromium', channel: 'chromium', headless: true, proxy: false }],
      // The Translator can't classify: that pair never produces a cell, and must not force a launch.
      backends: [backend.mock({ options: { delayMs: 1 } }), backend.translator({ id: 'tr' })],
      suites: [{ ...sentiment, limit: 2 }],
      run: { outDir: dir, profilesDir: path.join(dir, 'profiles'), port: 0, timeoutMs: 5000, retries: 0 },
    };
    const first = await runEvals(cfg, { log: () => {} });
    expect(first.run.cells.map((c) => c.key)).toEqual(['sentiment/mock/chromium']);
    const logs: string[] = [];
    await runEvals(cfg, { log: (m) => logs.push(m), resume: { run: structuredClone(first.run), file: first.file } });
    expect(logs).toContain('chromium: nothing to run');
    expect(logs.some((m) => m.startsWith('launching'))).toBe(false);
  });

  it('merges runs: later cells replace earlier ones, new ones are added', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-merge-'));
    const one = (await runEvals(config(true, dir), { log: () => {} })).run;
    const two = (await runEvals({ ...config(false, dir), backends: [backend.mock({ id: 'b', runtime: 'node' as const }), backend.mock({ id: 'c', runtime: 'node' as const })] }, { log: () => {} })).run;
    const warnings: string[] = [];
    const merged = mergeRuns(
      [{ ...one, notes: ['kept previous result for sentiment/b/node (retry produced no ok examples: unavailable)'] }, { ...two, notes: ['n'] }],
      { warn: (m) => warnings.push(m) },
    );
    expect(merged.runId).toBe(one.runId);
    expect(merged.cells.map((c) => [c.key, c.load.status])).toEqual([
      ['sentiment/a/node', 'ok'],
      ['sentiment/b/node', 'ok'],
      ['sentiment/c/node', 'ok'],
    ]);
    expect(merged.notes).toEqual(['n']);
    expect(warnings).toEqual([]);
    expect(one.cells[1].load.status).toBe('unavailable');
    mergeRuns([one, { ...two, host: { ...two.host, cpuModel: 'other' } }], { warn: (m) => warnings.push(m) });
    expect(warnings[0]).toMatch(/not comparable/);
  });
});

describe('decode rate', () => {
  // 10 tokens, one every 20 ms; the streamer holds back the first 5 and emits them as one chunk.
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const backend = (opts: { tokenEvents: boolean; countTokens: boolean }) => ({
    info: {},
    ...(opts.countTokens ? { countTokens: async (t: string) => t.trim().split(/\s+/).length } : {}),
    async run(_req: unknown, ctx: { onChunk(d: string): void; onToken?(): void }) {
      const words: string[] = [];
      for (let i = 1; i <= 10; i++) {
        await sleep(20);
        if (opts.tokenEvents) ctx.onToken?.();
        words.push(`w${i} `);
        if (i === 5) ctx.onChunk(words.join(''));
        if (i > 5) ctx.onChunk(`w${i} `);
      }
      return { output: words.join(''), outputTokens: 10, tokenCountSource: 'reported' as const };
    },
    async dispose() {},
  });
  const request = { exampleId: 'x', task: { type: 'generate' as const }, input: { text: '' } };

  it('uses token events when the backend reports them', async () => {
    const { executeRequest } = await import('../packages/web-ai-evals/dist/backends/execute.js');
    const res = await executeRequest(backend({ tokenEvents: true, countTokens: false }), request);
    expect(res.timings.tokensPerSecondBasis).toBe('tokens');
    expect(res.timings.tokensPerSecond).toBeGreaterThan(35);
    expect(res.timings.tokensPerSecond).toBeLessThan(60);
  });

  it('leaves out the tokens buffered into the first chunk', async () => {
    const { executeRequest } = await import('../packages/web-ai-evals/dist/backends/execute.js');
    const res = await executeRequest(backend({ tokenEvents: false, countTokens: true }), request);
    expect(res.timings.tokensPerSecondBasis).toBe('tokens');
    // 5 tokens after the first chunk over ~100 ms: ~50/s, not the ~90/s that (10 - 1) / 100 ms gives.
    expect(res.timings.tokensPerSecond).toBeGreaterThan(35);
    expect(res.timings.tokensPerSecond).toBeLessThan(60);
  });

  it('falls back to a chunk rate without token information', async () => {
    const { executeRequest } = await import('../packages/web-ai-evals/dist/backends/execute.js');
    const b = backend({ tokenEvents: false, countTokens: false });
    const res = await executeRequest({ ...b, run: async (r: unknown, c: Parameters<typeof b.run>[1]) => ({ ...(await b.run(r, c)), outputTokens: undefined, tokenCountSource: undefined }) }, request);
    expect(res.timings.tokensPerSecondBasis).toBe('chunks');
  });
});

describe('reasoning output', () => {
  it('strips a leading think block and nothing else', async () => {
    const { stripReasoning } = await import('../packages/web-ai-evals/dist/backends/execute.js');
    expect(stripReasoning('<think>\nhmm, positive?\n</think>\n\npositive')).toBe('positive');
    expect(stripReasoning('<think></think>negative')).toBe('negative');
    expect(stripReasoning('neutral <think>x</think>')).toBe('neutral <think>x</think>');
  });
});

describe('reasoning and timing', () => {
  it('counts reasoning tokens for timing but returns only the answer', async () => {
    const { executeRequest } = await import('../packages/web-ai-evals/dist/backends/execute.js');
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const words = ['<think>', 'a', 'b', 'c', '</think>', 'positive'];
    const res = await executeRequest(
      {
        info: {},
        countTokens: async (t: string) => t.trim().split(/\s+/).length,
        async run(_r: unknown, ctx: { onChunk(d: string): void }) {
          for (const w of words) {
            await sleep(15);
            ctx.onChunk(`${w} `);
          }
          return { output: words.join(' ') };
        },
        async dispose() {},
      },
      { exampleId: 'x', task: { type: 'classify' as const }, input: { text: '' } },
    );
    expect(res.output).toBe('positive');
    expect(res.timings.outputTokens).toBe(6);
    expect(res.timings.tokensPerSecondBasis).toBe('tokens');
  });
});

describe('decisions', () => {
  it('builds a response schema and parses answers from generative output', async () => {
    const { decisionJsonSchema, parseDecisions, resolveInput } = await import('web-ai-evals');
    const { triage } = await import('web-ai-evals/suites');
    const questions = triage.task.questions!;
    const schema = decisionJsonSchema(questions) as { properties: Record<string, { enum: string[] }>; required: string[] };
    expect(schema.required).toEqual(['category', 'urgent', 'frustration']);
    expect(schema.properties.urgent.enum).toEqual(['true', 'false']);
    expect(schema.properties.frustration.enum).toEqual(['0', '1', '2', '3', '4']);
    expect(resolveInput({ id: 'x', input: 'hi' }, triage.task).schema).toEqual(schema);
    // Fenced JSON, a boolean value, a number value, an invalid option and case differences.
    expect(parseDecisions('```json\n{"category":"Billing","urgent":true,"frustration":3}\n```', questions)).toEqual({ category: 'billing', urgent: 'true', frustration: '3' });
    expect(parseDecisions('{"category":"sales","urgent":"no"}', questions)).toEqual({});
    expect(parseDecisions('not json', questions)).toEqual({});
  });

  it('puts the text first in the default prompt and shows a valid JSON answer shape', async () => {
    const { answerShape, renderPrompt } = await import('web-ai-evals');
    const { triage } = await import('web-ai-evals/suites');
    const prompt = renderPrompt(triage.task, { text: 'My card was charged twice.' });
    expect(prompt.indexOf('My card was charged twice.')).toBeLessThan(prompt.indexOf('- category:'));
    expect(prompt).toContain('{"category": "billing | technical | account | shipping | other", "urgent": "true | false", "frustration": "0 | 1 | 2 | 3 | 4"}');
    const odd = answerShape([{ id: 'say "hi"', type: 'choice', prompt: 'p', options: [{ label: 'a\\b' }] }]);
    expect(Object.keys(JSON.parse(odd))).toEqual(['say "hi"']);
  });

  it('scores answers and computes per-question accuracy, MAE and calibration', async () => {
    const { decisions } = await import('web-ai-evals/scorers');
    const { triage } = await import('web-ai-evals/suites');
    const scorer = decisions();
    const task = triage.task;
    const example = { id: 'a', input: 'x', expected: { category: 'billing', urgent: 'true', frustration: '3' } };
    const input = { text: 'x' };
    // Generative output: 2 of 3 right.
    const gen = await scorer.score({ example, input, task, output: '{"category":"billing","urgent":"false","frustration":"3"}' });
    expect((gen as { score: number }).score).toBeCloseTo(2 / 3);
    // Decisions API output: structured result in extra.decision wins over the text.
    const decision = {
      category: { label: 'billing', confidence: 0.9, probabilities: { billing: 0.9, technical: 0.05, account: 0.05, shipping: 0, other: 0 } },
      urgent: { label: 'true', confidence: 0.6, probabilities: { true: 0.6, false: 0.4 } },
      frustration: { label: '4', confidence: 0.5, expectedScore: 3.5, probabilities: { '0': 0, '1': 0, '2': 0, '3': 0.5, '4': 0.5 } },
    };
    const structured = await scorer.score({ example, input, task, output: 'ignored', extra: { decision } });
    expect((structured as { score: number }).score).toBeCloseTo(2 / 3);
    const agg = scorer.aggregate!([{ example, input, output: 'ignored', score: 2 / 3, extra: { decision }, task }]);
    expect(agg['category.accuracy']).toBe(1);
    expect(agg['frustration.accuracy']).toBe(0);
    expect(agg['frustration.mae']).toBeCloseTo(0.5);
    expect(agg.brier).toBeGreaterThan(0);
    expect(agg.confidence).toBeCloseTo((0.9 + 0.6 + 0.5) / 3);
    expect(agg.ece).toBeGreaterThanOrEqual(0);
  });

  it('runs a decide suite end to end with the mock backend, in the page and natively', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-decide-'));
    const { triage } = await import('web-ai-evals/suites');
    const { run } = await runEvals(
      {
        browsers: [{ id: 'chromium', channel: 'chromium', headless: true, proxy: false }],
        backends: withNativeReference(backend.mock({ options: { delayMs: 1 } })),
        suites: [{ ...triage, limit: 6 }],
        run: { outDir: dir, profilesDir: path.join(dir, 'profiles'), port: 0, retries: 0 },
      },
      { log: () => {} },
    );
    expect(run.cells.map((c) => c.key)).toEqual(['triage/mock/chromium', 'triage/mock-native/node']);
    for (const cell of run.cells) {
      expect(cell.summary.ok).toBe(6);
      expect(JSON.parse(cell.results[0].output!)).toHaveProperty('category');
      expect(cell.summary.aggregates['decisions.category.accuracy']).toBeGreaterThanOrEqual(0);
    }
    const [p] = computeParity(run.cells);
    expect(p).toMatchObject({ agreement: 1, delta: 0 });
  });

  it('has a decisionModel helper and the decisions and mtp presets', async () => {
    const { FLAG_PRESETS } = await import('web-ai-evals');
    expect(backend.decisionModel({ backend: 'language-model' })).toEqual({ id: 'decisions-language-model', kind: 'decision', options: { backend: 'language-model' } });
    expect(backend.decisionModel()).toEqual({ id: 'decisions', kind: 'decision' });
    expect(FLAG_PRESETS.decisions.enable).toEqual(['AIDecisionModelAPI']);
    expect(FLAG_PRESETS.mtp.enable).toContain('OnDeviceModelSpeculativeDecoding');
  });
});
