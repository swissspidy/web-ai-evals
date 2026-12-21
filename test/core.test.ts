import { describe, expect, it } from 'vitest';
import {
  bootstrapMeanCI,
  browserArgs,
  builtInCpuFallbackWarning,
  computeRepeatStats,
  DEFAULT_PROMPTS,
  distribution,
  exampleScoreMeans,
  extractJson,
  hasOverriddenPerformanceClass,
  IGNORED_DEFAULT_ARGS,
  latestEdgeVersions,
  matchLabel,
  medianConfidenceInterval,
  pairedDiffCI,
  parseJsonl,
  renderPrompt,
  resolveInput,
  resolveTask,
  scoreConfidenceInterval,
  tokensPerSecondDistribution,
  wilsonInterval,
} from 'web-ai-evals';
import { executeRequest, stripReasoning } from '../packages/web-ai-evals/src/backends/execute.js';

describe('parseJsonl', () => {
  it('parses examples, skips blanks and comments, defaults ids', () => {
    const ex = parseJsonl('{"input":"a","expected":"x"}\n\n// note\n{"id":"b","input":{"text":"b"}}\n');
    expect(ex).toEqual([
      { id: '1', input: 'a', expected: 'x', meta: undefined },
      { id: 'b', input: { text: 'b' }, expected: undefined, meta: undefined },
    ]);
  });
  it('reports line numbers for bad lines and duplicate ids', () => {
    expect(() => parseJsonl('{"input":"a"}\n{oops', 'd.jsonl')).toThrow('d.jsonl:2');
    expect(() => parseJsonl('{"id":"x","input":"a"}\n{"id":"x","input":"b"}')).toThrow('duplicate id "x"');
    expect(() => parseJsonl('{"input":3}')).toThrow('"input" must be');
  });
});

describe('prompts', () => {
  it('fills task defaults and renders templates', () => {
    const task = { type: 'translate' as const, sourceLanguage: 'en', targetLanguage: 'de' };
    const input = resolveInput({ id: '1', input: 'Hello' }, task);
    expect(input).toEqual({ text: 'Hello', sourceLanguage: 'en', targetLanguage: 'de' });
    expect(renderPrompt(task, input)).toContain('from English to German');
    expect(renderPrompt({ type: 'generate', prompt: '{{text}} / {{unknown}}' }, input)).toBe('Hello / {{unknown}}');
  });
  it('stamps DEFAULT_PROMPTS into tasks without an explicit prompt', () => {
    const task = { type: 'decide' as const };
    expect(resolveTask(task)).toEqual({ type: 'decide', prompt: DEFAULT_PROMPTS.decide });
    expect(resolveTask({ type: 'decide', prompt: 'Custom: {{text}}' })).toEqual({ type: 'decide', prompt: 'Custom: {{text}}' });
  });
  it('matches labels in free-form answers', () => {
    const labels = ['positive', 'negative', 'neutral'];
    expect(matchLabel('Positive.', labels)).toBe('positive');
    expect(matchLabel('**negative**', labels)).toBe('negative');
    expect(matchLabel('The sentiment is neutral, not negative.', labels)).toBe('neutral');
    expect(matchLabel('no idea', labels)).toBeUndefined();
  });
  it('extracts JSON from fenced or chatty output', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(extractJson('Sure! {"a": {"b": 2}} Hope this helps')).toBe('{"a": {"b": 2}}');
  });
});

describe('distribution', () => {
  it('computes percentiles ignoring undefined and NaN', () => {
    const d = distribution([1, 2, 3, 4, undefined, NaN, 5])!;
    expect(d.n).toBe(5);
    expect(d.p50).toBe(3);
    expect(d.min).toBe(1);
    expect(d.max).toBe(5);
    expect(d.mean).toBe(3);
    expect(distribution([])).toBeUndefined();
  });

  it('suppresses sparse tokens/s regardless of basis while keeping well-covered rates', () => {
    const single = () => ({ timings: { totalMs: 4 } });
    const chunked = (tps: number) => ({ timings: { totalMs: 6, tokensPerSecond: tps, tokensPerSecondBasis: 'chunks' as const } });
    const tokenized = (tps: number) => ({ timings: { totalMs: 6, tokensPerSecond: tps, tokensPerSecondBasis: 'tokens' as const } });

    // 6 chunk-based samples out of 200 (e.g. chrome-translator): suppressed.
    const sparseChunks = [...Array.from({ length: 6 }, () => chunked(427)), ...Array.from({ length: 194 }, single)];
    expect(tokensPerSecondDistribution(sparseChunks)).toBeUndefined();

    // 2 chunk-based samples out of 6: also suppressed.
    expect(tokensPerSecondDistribution([chunked(300), chunked(400), single(), single(), single(), single()])).toBeUndefined();

    // 3 token-based samples out of 300 (e.g. 1-token classifier with 3 outlier outputs): suppressed.
    const sparseTokens = [...Array.from({ length: 3 }, () => tokenized(55)), ...Array.from({ length: 297 }, single)];
    expect(tokensPerSecondDistribution(sparseTokens)).toBeUndefined();

    // Full coverage: kept for both bases.
    expect(tokensPerSecondDistribution(Array.from({ length: 60 }, () => chunked(80)))?.p50).toBe(80);
    expect(tokensPerSecondDistribution(Array.from({ length: 60 }, () => tokenized(95)))?.p50).toBe(95);

    // Small dataset with 100% coverage: kept.
    expect(tokensPerSecondDistribution([chunked(50), chunked(60), chunked(70)])?.p50).toBe(60);
  });
});

describe('confidence intervals and repeats', () => {
  it('computes Wilson intervals accurately including boundaries', () => {
    expect(wilsonInterval(1, 1)).toBeUndefined();
    const ci = wilsonInterval(280, 300)!;
    expect(ci.method).toBe('wilson');
    expect(ci.n).toBe(300);
    expect(ci.low).toBeCloseTo(0.899, 2);
    expect(ci.high).toBeCloseTo(0.956, 2);
    const perfect = wilsonInterval(150, 150)!;
    expect(perfect.high).toBe(1);
    expect(perfect.low).toBeLessThan(0.98);
    expect(perfect.low).toBeGreaterThan(0.97);
    expect(wilsonInterval(0, 100)!.low).toBe(0);
  });

  it('computes deterministic bootstrap CIs and exact order-statistic median CIs', () => {
    const xs = [0.2, 0.3, 0.35, 0.4, 0.5, 0.6, 0.25, 0.45];
    expect(bootstrapMeanCI(xs)).toEqual(bootstrapMeanCI(xs));
    expect(bootstrapMeanCI([0.5, 0.5, 0.5])).toEqual({ low: 0.5, high: 0.5, level: 0.95, method: 'bootstrap', n: 3 });
    expect(bootstrapMeanCI([0.5])).toBeUndefined();

    expect(medianConfidenceInterval([1, 2, 3, 4, 5])).toBeUndefined();
    expect(medianConfidenceInterval([10, 20, 30, 40, 50, 60])).toEqual({ low: 10, high: 60, level: 0.95, method: 'order-stat', n: 6 });
    const sixty = Array.from({ length: 60 }, (_, i) => i);
    const m60 = medianConfidenceInterval(sixty)!;
    expect([m60.low, m60.high]).toEqual([21, 38]);
    const big = Array.from({ length: 300 }, (_, i) => i);
    const m300 = medianConfidenceInterval(big)!;
    expect(m300.low).toBeLessThan(150);
    expect(m300.high).toBeGreaterThan(150);
  });

  it('clusters score CIs by exampleId so repeats do not cause pseudoreplication', () => {
    const once = Array.from({ length: 40 }, (_, i) => ({
      exampleId: `e${i}`,
      repeat: 1,
      status: 'ok' as const,
      output: i < 32 ? 'positive' : 'negative',
      scores: { accuracy: i < 32 ? 1 : 0 },
    }));
    const thrice = [1, 2, 3].flatMap((repeat) => once.map((r) => ({ ...r, repeat })));
    expect(scoreConfidenceInterval(thrice, 'accuracy')).toEqual(scoreConfidenceInterval(once, 'accuracy'));
    expect(scoreConfidenceInterval(thrice, 'accuracy')?.n).toBe(40);

    // Fractional example means across repeats switch to bootstrap with n = unique examples.
    const noisy = thrice.map((r) => (r.exampleId === 'e0' && r.repeat === 3 ? { ...r, output: 'negative', scores: { accuracy: 0 } } : r));
    const noisyCi = scoreConfidenceInterval(noisy, 'accuracy')!;
    expect(noisyCi.method).toBe('bootstrap');
    expect(noisyCi.n).toBe(40);

    const rs = computeRepeatStats(noisy, ['accuracy'])!;
    expect(rs.repeats).toBe(3);
    expect(rs.outputAgreement).toBeCloseTo(39 / 40);
    expect(rs.scoreSd.accuracy).toBeGreaterThan(0);
    expect(computeRepeatStats(once, ['accuracy'])).toBeUndefined();

    // All-error cell (e.g. load failure) has no CI.
    expect(scoreConfidenceInterval(once.map((r) => ({ ...r, status: 'error' as const, scores: {} })), 'accuracy')).toBeUndefined();
  });

  it('computes paired bootstrap CIs and checks significance only when n >= 6', () => {
    const mk = (vals: number[]) =>
      exampleScoreMeans(
        vals.map((v, i) => ({ exampleId: `e${i}`, status: 'ok' as const, scores: { s: v } })),
        's',
      );
    const small = pairedDiffCI(mk([0, 0, 0, 0, 0]), mk([1, 1, 1, 1, 1]))!;
    expect(small.significant).toBeUndefined();
    const clear = pairedDiffCI(mk([0, 0, 0, 0, 0, 0, 0, 0]), mk([1, 1, 1, 1, 1, 1, 1, 1]))!;
    expect(clear.delta).toBe(1);
    expect(clear.significant).toBe(true);
    const tie = pairedDiffCI(mk([1, 0, 1, 0, 1, 0, 1, 0]), mk([0, 1, 0, 1, 0, 1, 0, 1]))!;
    expect(tie.delta).toBe(0);
    expect(tie.significant).toBe(false);
  });
});

describe('executeRequest, stripReasoning, browserArgs, and Edge freshness', () => {
  it('strips Qwen <think> and Gemma 4 <|channel>thought blocks', () => {
    expect(stripReasoning('<think>\nlet me think\n</think>\n\npositive')).toBe('positive');
    expect(stripReasoning('<|channel>thought\nreasoning here<channel|>Final summary.')).toBe('Final summary.');
    expect(stripReasoning('plain answer')).toBe('plain answer');
  });

  it('keeps totalTokens and firstTokens on the same tokenizer basis and skips zero-token trailing chunks', async () => {
    const req = { exampleId: '1', task: { type: 'generate' as const }, input: { text: 'hi' } };
    const counts: Record<string, number> = { positive: 1, 'positive\n': 1, 'Hello': 1, 'Hello world foo': 3 };
    const single = await executeRequest(
      {
        info: {},
        async run(_r, ctx) {
          ctx.onChunk('positive');
          await new Promise((r) => setTimeout(r, 5));
          ctx.onChunk('\n');
          return { output: 'positive\n' };
        },
        countTokens: async (t) => counts[t],
        dispose: async () => {},
      },
      req,
    );
    expect(single.timings.outputTokens).toBe(1);
    expect(single.timings.tokensPerSecond).toBeUndefined();

    // Reported outputTokens includes EOS (4), while streamed text is 3 tokens (1 in first chunk -> 2 decoded).
    const reported = await executeRequest(
      {
        info: {},
        async run(_r, ctx) {
          ctx.onChunk('Hello');
          await new Promise((r) => setTimeout(r, 20));
          ctx.onChunk(' world foo');
          return { output: 'Hello world foo', outputTokens: 4, tokenCountSource: 'reported' };
        },
        countTokens: async (t) => counts[t],
        dispose: async () => {},
      },
      req,
    );
    expect(reported.timings.outputTokens).toBe(4);
    expect(reported.timings.tokensPerSecondBasis).toBe('tokens');
    expect(reported.timings.tokensPerSecond).toBeLessThan(120);
  });

  it('deduplicates enabled features across overlapping presets', () => {
    const { args } = browserArgs({ channel: 'chrome', presets: ['gemma4', 'mtp'] });
    const enable = args.find((a) => a.startsWith('--enable-features='))!.slice('--enable-features='.length).split(',');
    expect(enable.length).toBe(new Set(enable).size);
    expect(enable).toContain('OnDeviceModelSpeculativeDecoding');
    expect(enable).toContain('AIApiFoundationalModel:model_version/v4');
  });

  it('ignores Playwright 1.66 performance-class override and detects CPU fallback', async () => {
    expect(IGNORED_DEFAULT_ARGS).toContain('--optimization-guide-performance-class=8');

    const { mkdtemp, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-prof-'));
    expect(await hasOverriddenPerformanceClass(dir)).toBe(false);
    await writeFile(
      path.join(dir, 'Local State'),
      JSON.stringify({ optimization_guide: { on_device: { performance_class: 8, performance_class_gpu_id: '0:0:' } } }),
    );
    expect(await hasOverriddenPerformanceClass(dir)).toBe(true);
    await writeFile(
      path.join(dir, 'Local State'),
      JSON.stringify({ optimization_guide: { on_device: { performance_class: 8, performance_class_gpu_id: '8086:1234:1.0' } } }),
    );
    expect(await hasOverriddenPerformanceClass(dir)).toBe(false);

    const gpuEnv = { webgpu: true, isFallbackAdapter: false, flags: ['--enable-features=AIDecisionModelAPI'] };
    expect(builtInCpuFallbackWarning({ activeAsset: 'nano_v3_cpu_component', performanceClass: '8', performanceClassGpuId: '0:0:' }, gpuEnv)).toContain(
      'nano_v3_cpu_component',
    );
    expect(builtInCpuFallbackWarning({ activeAsset: 'nano_v3_gpu_component', performanceClass: '6' }, gpuEnv)).toBeUndefined();
    expect(
      builtInCpuFallbackWarning(
        { activeAsset: 'nano_v3_cpu_component', performanceClass: '6' },
        { ...gpuEnv, flags: ['--enable-features=OnDeviceModelForceCpuBackend'] },
      ),
    ).toBeUndefined();
    expect(builtInCpuFallbackWarning({ activeAsset: 'nano_v3_cpu_component' }, { ...gpuEnv, isFallbackAdapter: true })).toBeUndefined();
  });

  it('reads latest Microsoft Edge release per channel and platform', async () => {
    const fakeFetch = (async () =>
      new Response(
        JSON.stringify([
          {
            Product: 'Dev',
            Releases: [
              { Platform: 'MacOS', ProductVersion: '160.0.4416.0' },
              { Platform: 'MacOS', ProductVersion: '161.0.4465.0' },
              { Platform: 'Windows', ProductVersion: '162.0.0.1' },
            ],
          },
        ]),
      )) as unknown as typeof fetch;
    expect(await latestEdgeVersions('msedge-dev', { platform: 'MacOS', fetch: fakeFetch })).toEqual({ latest: '161.0.4465.0' });
    expect(await latestEdgeVersions('chrome', { platform: 'MacOS', fetch: fakeFetch })).toBeUndefined();
  });

  it('hardens startRuntimeServer methods, headers, and sibling-prefix path boundary', async () => {
    const { mkdtemp, mkdir, writeFile } = await import('node:fs/promises');
    const os = await import('node:os');
    const path = await import('node:path');
    const { startRuntimeServer } = await import('web-ai-evals');
    const base = await mkdtemp(path.join(os.tmpdir(), 'wae-srv-'));
    const root = path.join(base, 'www');
    const sibling = path.join(base, 'www-secret');
    await mkdir(root);
    await mkdir(sibling);
    await writeFile(path.join(root, 'index.html'), 'ok');
    await writeFile(path.join(sibling, 'secret.txt'), 'nope');
    const srv = await startRuntimeServer(0, root);
    try {
      const ok = await fetch(srv.url);
      expect(ok.status).toBe(200);
      expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
      expect((await fetch(srv.url, { method: 'POST' })).status).toBe(405);
      // Encoded traversal targeting a sibling directory that shares the root's prefix.
      const trav = await fetch(`${srv.url}..%2Fwww-secret%2Fsecret.txt`);
      expect([403, 404]).toContain(trav.status);
    } finally {
      await srv.close();
    }
  });

  it('recreates built-in generative sessions between repeats to draw a fresh seed', async () => {
    const { resolveConfig, runCell } = await import('web-ai-evals');
    const { exactMatch } = await import('web-ai-evals/scorers');
    const countLoads = async (kind: 'prompt-api' | 'summarizer' | 'transformers') => {
      let loads = 0;
      let unloads = 0;
      const spec = { id: kind, kind, repeats: 3, ...(kind === 'transformers' ? { model: 'm' } : {}) };
      const suite = {
        id: 's',
        dataset: [{ id: 'e1', input: 'hi', expected: 'ok' }],
        task: { type: (kind === 'summarizer' ? 'summarize' : 'generate') as 'summarize' | 'generate' },
        scorers: [exactMatch()],
      };
      const config = resolveConfig({ browsers: ['chrome'], backends: [spec], suites: [suite] }, '.');
      const loaded = { suite, ref: { id: 's', sha256: 'x', examples: 1 }, examples: suite.dataset, byId: new Map([['e1', suite.dataset[0]]]) };
      const session = {
        id: 'chrome',
        alive: true,
        availability: async () => ({ availability: 'available' as const }),
        load: async () => {
          loads++;
          return { status: 'ok' as const, availabilityBefore: { availability: 'available' as const }, downloaded: false, loadMs: 1 };
        },
        run: async () => ({ status: 'ok' as const, output: `ok-${loads}`, timings: { totalMs: 5, ttftMs: 2 }, attempts: 1 }),
        unload: async () => {
          unloads++;
        },
        resetPage: async () => {},
        environment: async () => ({
          browser: { id: 'chrome', name: 'Google Chrome', version: '160', userAgent: '', headless: true },
          os: { platform: 'darwin', release: '27', arch: 'arm64' },
          hardware: { cores: 4 },
          webgpu: true,
          crossOriginIsolated: true,
          backend: { kind },
          flags: [],
        }),
        close: async () => {},
      };
      const cell = await runCell(session, config, loaded, spec, () => {});
      return { loads, unloads, outputs: cell!.results.map((r) => r.output) };
    };
    expect(await countLoads('prompt-api')).toEqual({ loads: 3, unloads: 3, outputs: ['ok-1', 'ok-2', 'ok-3'] });
    expect(await countLoads('summarizer')).toEqual({ loads: 3, unloads: 3, outputs: ['ok-1', 'ok-2', 'ok-3'] });
    expect(await countLoads('transformers')).toEqual({ loads: 1, unloads: 1, outputs: ['ok-1', 'ok-1', 'ok-1'] });
  });
});
