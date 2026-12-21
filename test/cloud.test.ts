import { mkdtemp } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backend, costOf, NativeSession, resolveConfig, runEvals } from 'web-ai-evals';
import { sentiment, triage } from 'web-ai-evals/suites';

/** One fake server for the three cloud APIs: it records each request and streams a fixed answer. */
let server: Server;
let base: string;
const seen: { path: string; headers: IncomingMessage['headers']; body: Record<string, unknown> }[] = [];

const sse = (events: [string | undefined, unknown][]) => events.map(([event, data]) => `${event ? `event: ${event}\n` : ''}data: ${JSON.stringify(data)}\n\n`).join('');

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as Record<string, unknown>;
      seen.push({ path: req.url ?? '', headers: req.headers, body });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (req.url?.startsWith('/v1/messages')) {
        res.end(
          sse([
            ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 40, output_tokens: 1 } } }],
            ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
            ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'posi' } }],
            ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'tive' } }],
            ['content_block_stop', { type: 'content_block_stop', index: 0 }],
            ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } }],
            ['message_stop', { type: 'message_stop' }],
          ]),
        );
      } else if (req.url?.includes(':streamGenerateContent')) {
        res.end(
          sse([
            [undefined, { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }] } }] }],
            [undefined, { candidates: [{ content: { parts: [{ text: 'posi' }] } }] }],
            [undefined, { candidates: [{ content: { parts: [{ text: 'tive' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 2, thoughtsTokenCount: 8 }, modelVersion: 'gemini-test-001' }],
          ]),
        );
      } else {
        res.end(
          sse([
            [undefined, { model: 'gpt-test', choices: [{ delta: { content: 'posi' } }] }],
            [undefined, { model: 'gpt-test', choices: [{ delta: { content: 'tive' }, finish_reason: 'stop' }] }],
            [undefined, { model: 'gpt-test', choices: [], usage: { prompt_tokens: 40, completion_tokens: 10 } }],
          ]) + 'data: [DONE]\n\n',
        );
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('cloud backends', () => {
  it('build specs that run in the cloud runtime, and keep keys out of them', () => {
    expect(backend.claude('claude-opus-5-5', { effort: 'low' })).toEqual({
      id: 'claude-opus-5-5',
      kind: 'cloud',
      model: 'claude-opus-5-5',
      runtime: 'cloud',
      options: { provider: 'anthropic', effort: 'low' },
    });
    expect(backend.openai('gpt-x', { baseUrl: 'http://localhost:1234/v1' }).id).toBe('gpt-x-openai');
    expect(() => resolveConfig({ browsers: [], backends: [{ id: 'c', kind: 'cloud', model: 'm' }], suites: [sentiment] }, '.')).toThrow(/cloud/);
    // A key in options would be saved in the run file, even for an unavailable cell.
    expect(() => resolveConfig({ browsers: [], backends: [{ ...backend.gemini('g'), options: { provider: 'gemini', apiKey: 'secret' } }], suites: [sentiment] }, '.')).toThrow(/environment variable/);
  });

  it('price each model that ran, and give no cost rather than a wrong one', () => {
    const table = { a: { input: 2, output: 10, cacheRead: 0.2 }, b: { input: 1, output: 5 } };
    expect(costOf(table, [{ model: 'a', inputTokens: 1000, outputTokens: 100, cacheReadInputTokens: 1000 }, { model: 'b', inputTokens: 1000, outputTokens: 100 }])).toBeCloseTo(
      (2000 + 1000 + 200 + 1000 + 500) / 1e6,
    );
    expect(costOf(table, [{ model: 'unknown', inputTokens: 1, outputTokens: 1 }])).toBeUndefined();
    expect(costOf({ input: 1, output: 1 }, [{ inputTokens: 1e6, outputTokens: 0 }])).toBe(1);
  });

  it('report what is missing before running', async () => {
    const session = new NativeSession(undefined, 'cloud');
    // Restored variable by variable: replacing process.env with a copy would hide later
    // changes from child processes (the native worker).
    const saved = { GEMINI_API_KEY: process.env.GEMINI_API_KEY, GOOGLE_API_KEY: process.env.GOOGLE_API_KEY };
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    try {
      expect(await session.availability(backend.gemini('g'), sentiment.task)).toMatchObject({ availability: 'unavailable', reason: expect.stringMatching(/GEMINI_API_KEY/) });
      const leaky = { ...backend.gemini('g'), options: { provider: 'gemini', apiKey: 'secret' } };
      expect(await session.availability(leaky, sentiment.task)).toMatchObject({ availability: 'unavailable', reason: expect.stringMatching(/environment variable/) });
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
    }
  });

  it('run Claude, Gemini and an OpenAI-compatible API with the same prompts, timing and token counts', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'wae-cloud-'));
    process.env.WAE_TEST_KEY = 'test-key';
    process.env.ANTHROPIC_API_KEY ??= 'test-anthropic-key';
    const prices = { 'claude-test': { input: 1, output: 10 } };
    const { run } = await runEvals(
      {
        browsers: [],
        backends: [
          backend.claude('claude-test', { baseUrl: base, effort: 'low', prices }),
          backend.gemini('gemini-test', { baseUrl: base, apiKeyEnv: 'WAE_TEST_KEY', effort: 'xhigh', generation: { temperature: 0 } }),
          backend.openai('gpt-test', { baseUrl: `${base}/v1`, apiKeyEnv: 'WAE_TEST_KEY', generation: { maxTokens: 300, topP: 0.9 } }),
        ],
        suites: [{ ...sentiment, limit: 2 }, { ...triage, limit: 1 }],
        run: { outDir: dir, port: 0, timeoutMs: 10_000, retries: 0 },
      },
      { log: () => {} },
    );
    expect(run.cells.map((c) => c.key)).toEqual([
      'sentiment/claude-test/cloud',
      'sentiment/gemini-test/cloud',
      'sentiment/gpt-test-openai/cloud',
      'triage/claude-test/cloud',
      'triage/gemini-test/cloud',
      'triage/gpt-test-openai/cloud',
    ]);
    for (const cell of run.cells.slice(0, 3)) {
      expect([cell.key, cell.load.error ?? cell.results[0].error]).toEqual([cell.key, undefined]);
      expect(cell.summary.ok).toBe(2);
      expect(cell.environment.browser).toMatchObject({ id: 'cloud', name: 'Cloud API' });
      expect(cell.results[0].output).toBe('positive');
      expect(cell.results[0].timings.ttftMs).toBeGreaterThan(0);
    }
    const [claude, gemini, openai] = run.cells;
    expect(claude.environment.browser.version).toBe('anthropic');
    expect(claude.results[0].timings).toMatchObject({ outputTokens: 10, inputTokens: 40 });
    expect(claude.results[0].extra).toMatchObject({ stopReason: 'end_turn', costUsd: (40 * 1 + 10 * 10) / 1e6 });
    // Gemini's thoughts are left out of the answer but billed as output.
    expect(gemini.results[0].timings.outputTokens).toBe(10);
    // Buffered SSE frames are not reported as a decode tokens/s rate without a local tokenizer.
    expect(gemini.results[0].timings.tokensPerSecond).toBeUndefined();
    expect(gemini.results[0].extra).toMatchObject({ servedBy: 'gemini-test-001', thinkingTokens: 8 });
    expect(openai.results[0].extra).toMatchObject({ servedBy: 'gpt-test', finishReason: 'stop' });

    // What went over the wire: the model, the prompt, the key from the named variable, and the
    // decide task's JSON schema as structured output.
    const claudeReq = seen.find((r) => r.path.startsWith('/v1/messages'))!;
    expect(claudeReq.body).toMatchObject({ model: 'claude-test', output_config: { effort: 'low' }, fallbacks: 'default' });
    expect(claudeReq.headers['anthropic-beta']).toContain('server-side-fallback-2026-07-01');
    const geminiReq = seen.find((r) => r.path.includes('gemini-test'))!;
    expect(geminiReq.headers['x-goog-api-key']).toBe('test-key');
    expect(geminiReq.body).toMatchObject({ generationConfig: { maxOutputTokens: 16000, temperature: 0, thinkingConfig: { thinkingLevel: 'high' } } });
    expect(claudeReq.body).toMatchObject({ max_tokens: 16000 });
    expect(claudeReq.body).not.toHaveProperty('temperature');
    const openaiReq = seen.filter((r) => r.path === '/v1/chat/completions');
    expect(openaiReq[0].headers.authorization).toBe('Bearer test-key');
    expect(openaiReq[0].body).toMatchObject({ max_completion_tokens: 300, top_p: 0.9 });
    expect(openaiReq.at(-1)!.body).toMatchObject({ response_format: { type: 'json_schema' } });
    const triageClaude = seen.filter((r) => r.path.startsWith('/v1/messages')).at(-1)!;
    expect(triageClaude.body).toMatchObject({ output_config: { format: { type: 'json_schema' } } });
  });
});
