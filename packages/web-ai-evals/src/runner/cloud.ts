import { BACKEND_TASKS, renderPrompt, type BackendSpec, type TaskRequest } from '../core/index.js';
import { errorMessage, type BackendAdapter, type BackendRunResult, type LoadedBackend, type RunContext } from '../backends/types.js';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Cloud models, as the escalation target and the bar the on-device models are measured
 * against. They run in the native worker (runtime "cloud"), one request at a time, with
 * the same prompts, timing and scorers as every other backend.
 *
 * Providers:
 * - `anthropic`: Claude, through the official SDK (`@anthropic-ai/sdk`). Credentials come
 *   from the environment the way the SDK resolves them (ANTHROPIC_API_KEY, ...).
 * - `gemini`: the Gemini API (`generativelanguage.googleapis.com`), key in GEMINI_API_KEY.
 * - `openai`: any OpenAI-compatible Chat Completions API (`options.baseUrl`), key in
 *   OPENAI_API_KEY.
 *
 * Keys are never part of the backend spec: specs are saved in run files. `options.apiKeyEnv`
 * names a different environment variable.
 */
export type CloudProvider = 'anthropic' | 'gemini' | 'openai';

export interface CloudOptions {
  provider: CloudProvider;
  /** API base URL (required for `openai` providers other than OpenAI; a proxy or test server otherwise). */
  baseUrl?: string;
  /** Environment variable holding the API key (default per provider). */
  apiKeyEnv?: string;
  /**
   * How hard the model thinks: Claude's `output_config.effort`, Gemini's `thinkingLevel`
   * (low, medium, high; higher levels map to high) and `reasoning_effort` for OpenAI-compatible APIs.
   */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /**
   * Claude: when a safety classifier declines, re-run the request on a fallback model in the
   * same call (server-side fallbacks, on by default). The model that answered is recorded.
   */
  fallbacks?: boolean;
  /**
   * Output token limit, thinking included. Falls back to `generation.maxTokens`, then 16,000:
   * reasoning models think before they answer, and a small limit can cut the answer off.
   */
  maxTokens?: number;
  /** Constrain the answer to the task's JSON schema where the API supports it (default true). */
  structuredOutput?: boolean;
  /**
   * USD per million tokens, to report the cost of each answer: one price for the model, or a
   * table keyed by the model id the API reports (so a fallback is priced at its own rates).
   * The same shape as Belay's `prices`.
   */
  prices?: TokenPrices | Record<string, TokenPrices>;
  /** Extra fields merged into the request body (provider-specific settings). */
  body?: Record<string, unknown>;
}

export interface TokenPrices {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** Tokens one answer used, per model that ran (a refusal fallback adds a second model). */
export interface CloudUsagePart {
  model?: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
}

const DEFAULT_KEY_ENV: Record<CloudProvider, string[]> = {
  anthropic: ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'],
  gemini: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openai: ['OPENAI_API_KEY'],
};

const DEFAULT_BASE: Partial<Record<CloudProvider, string>> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openai: 'https://api.openai.com/v1',
};

export function cloudOptions(spec: BackendSpec): CloudOptions {
  return (spec.options ?? {}) as unknown as CloudOptions;
}

function apiKey(o: CloudOptions): string | undefined {
  const names = o.apiKeyEnv ? [o.apiKeyEnv] : DEFAULT_KEY_ENV[o.provider];
  for (const n of names) if (process.env[n]) return process.env[n];
  return undefined;
}

/** `ant auth login` stores a profile the Anthropic SDK reads without any environment variable. */
const hasAnthropicProfile = () =>
  existsSync(path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'anthropic'));

const schemaOf = (o: CloudOptions, request: TaskRequest) =>
  o.structuredOutput === false ? undefined : (request.input.schema ?? request.task.responseSchema);

/** Cost of one answer in USD, when prices are configured and cover every model that ran. */
export function costOf(prices: CloudOptions['prices'], parts: CloudUsagePart[]): number | undefined {
  if (!prices || !parts.length) return undefined;
  let total = 0;
  for (const part of parts) {
    const p = typeof (prices as TokenPrices).input === 'number' ? (prices as TokenPrices) : part.model ? (prices as Record<string, TokenPrices>)[part.model] : undefined;
    if (!p) return undefined;
    total +=
      part.inputTokens * p.input +
      part.outputTokens * p.output +
      (part.cacheReadInputTokens ?? 0) * (p.cacheRead ?? p.input) +
      (part.cacheWriteInputTokens ?? 0) * (p.cacheWrite ?? p.input);
  }
  return total / 1e6;
}

/** The output token limit: the cloud option, then the backend's generation settings, then 16,000. */
const maxTokensOf = (o: CloudOptions, gen: { maxTokens?: number }) => o.maxTokens ?? gen.maxTokens ?? 16000;

const geminiThinking = (effort: CloudOptions['effort']) => (effort === 'low' || effort === 'medium' ? effort : effort ? 'high' : undefined);

/** Server-sent events from a fetch response: the parsed JSON of each `data:` line. */
async function* sse(res: Response, signal: AbortSignal): AsyncGenerator<Record<string, unknown>> {
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
  if (!res.body) throw new Error('response has no body');
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = res.body.getReader();
  try {
    for (;;) {
      if (signal.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        yield JSON.parse(data) as Record<string, unknown>;
      }
    }
  } finally {
    reader.releaseLock();
    await res.body.cancel().catch(() => {});
  }
}

const userPrompt = (request: TaskRequest) => renderPrompt(request.task, request.input);

async function runAnthropic(spec: BackendSpec, o: CloudOptions, request: TaskRequest, ctx: RunContext): Promise<BackendRunResult> {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ ...(o.baseUrl ? { baseURL: o.baseUrl } : {}), ...(o.apiKeyEnv ? { apiKey: apiKey(o) } : {}) });
  const schema = schemaOf(o, request);
  const fallbacks = o.fallbacks !== false;
  // Sampling settings (temperature, topP, topK) are not sent: current Claude models reject them.
  const gen = { ...spec.generation, ...request.generation };
  const stream = client.beta.messages.stream(
    {
      model: spec.model!,
      max_tokens: maxTokensOf(o, gen),
      ...(request.task.system ? { system: request.task.system } : {}),
      messages: [{ role: 'user', content: userPrompt(request) }],
      ...(o.effort || schema ? { output_config: { ...(o.effort ? { effort: o.effort } : {}), ...(schema ? { format: { type: 'json_schema' as const, schema } } : {}) } } : {}),
      // A declined request re-runs on a fallback model inside the same call.
      ...(fallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      ...(o.body ?? {}),
    },
    { signal: ctx.signal },
  );
  for await (const event of stream) {
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') ctx.onChunk(event.delta.text);
  }
  const message = await stream.finalMessage();
  if (message.stop_reason === 'refusal') throw new Error(`declined${message.stop_details?.category ? ` (${message.stop_details.category})` : ''}`);
  const output = message.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  const u = message.usage;
  const part = (x: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }, model?: string): CloudUsagePart => ({
    model,
    inputTokens: x.input_tokens,
    outputTokens: x.output_tokens,
    cacheReadInputTokens: x.cache_read_input_tokens ?? 0,
    cacheWriteInputTokens: x.cache_creation_input_tokens ?? 0,
  });
  // With a fallback, `usage.iterations` lists each model that ran; the top-level usage covers the last.
  const iterations = ((u as { iterations?: { type: string; model?: string; input_tokens: number; output_tokens: number }[] | null }).iterations ?? []).filter(
    (it) => it.type === 'message' || it.type === 'fallback_message',
  );
  const parts = iterations.length ? iterations.map((it) => part(it, it.model ?? spec.model)) : [part(u, message.model)];
  return {
    output,
    inputTokens: u.input_tokens,
    outputTokens: u.output_tokens,
    tokenCountSource: 'reported',
    extra: {
      stopReason: message.stop_reason,
      servedBy: message.model,
      ...(iterations.some((it) => it.type === 'fallback_message') ? { fellBack: true } : {}),
      thinkingTokens: (u as { output_tokens_details?: { thinking_tokens?: number } | null }).output_tokens_details?.thinking_tokens,
      usage: parts,
      costUsd: costOf(o.prices, parts),
    },
  };
}

async function runGemini(spec: BackendSpec, o: CloudOptions, request: TaskRequest, ctx: RunContext): Promise<BackendRunResult> {
  const gen = { ...spec.generation, ...request.generation };
  const schema = schemaOf(o, request);
  const url = `${o.baseUrl ?? DEFAULT_BASE.gemini}/models/${encodeURIComponent(spec.model!)}:streamGenerateContent?alt=sse`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: userPrompt(request) }] }],
    ...(request.task.system ? { systemInstruction: { parts: [{ text: request.task.system }] } } : {}),
    generationConfig: {
      maxOutputTokens: maxTokensOf(o, gen),
      ...(gen.temperature !== undefined ? { temperature: gen.temperature } : {}),
      ...(gen.topP !== undefined ? { topP: gen.topP } : {}),
      ...(gen.topK !== undefined ? { topK: gen.topK } : {}),
      ...(schema ? { responseMimeType: 'application/json', responseJsonSchema: schema } : {}),
      ...(o.effort ? { thinkingConfig: { thinkingLevel: geminiThinking(o.effort) } } : {}),
    },
    ...(o.body ?? {}),
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey(o) ?? '' },
    body: JSON.stringify(body),
    signal: ctx.signal,
  });
  let output = '';
  let usage: Record<string, number> | undefined;
  let finishReason: string | undefined;
  let modelVersion: string | undefined;
  for await (const chunk of sse(res, ctx.signal)) {
    const candidate = (chunk.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] | undefined)?.[0];
    for (const part of candidate?.content?.parts ?? []) {
      if (part.text && !part.thought) {
        output += part.text;
        ctx.onChunk(part.text);
      }
    }
    if (candidate?.finishReason) finishReason = candidate.finishReason;
    if (chunk.usageMetadata) usage = chunk.usageMetadata as Record<string, number>;
    if (typeof chunk.modelVersion === 'string') modelVersion = chunk.modelVersion;
  }
  const inputTokens = usage?.promptTokenCount;
  // Billed output includes the thinking tokens.
  const outputTokens = usage ? (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) : undefined;
  const cached = usage?.cachedContentTokenCount ?? 0;
  const parts: CloudUsagePart[] = usage
    ? [{ model: modelVersion ?? spec.model, inputTokens: (inputTokens ?? 0) - cached, outputTokens: outputTokens ?? 0, cacheReadInputTokens: cached }]
    : [];
  return {
    output,
    inputTokens,
    outputTokens,
    tokenCountSource: usage ? 'reported' : undefined,
    extra: { finishReason, servedBy: modelVersion, thinkingTokens: usage?.thoughtsTokenCount, usage: parts, costUsd: costOf(o.prices, parts) },
  };
}

async function runOpenAI(spec: BackendSpec, o: CloudOptions, request: TaskRequest, ctx: RunContext): Promise<BackendRunResult> {
  const gen = { ...spec.generation, ...request.generation };
  const schema = schemaOf(o, request);
  const messages = [
    ...(request.task.system ? [{ role: 'system', content: request.task.system }] : []),
    { role: 'user', content: userPrompt(request) },
  ];
  const body = {
    model: spec.model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
    max_completion_tokens: maxTokensOf(o, gen),
    ...(gen.temperature !== undefined ? { temperature: gen.temperature } : {}),
    ...(gen.topP !== undefined ? { top_p: gen.topP } : {}),
    ...(o.effort ? { reasoning_effort: o.effort } : {}),
    ...(schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema } } } : {}),
    ...(o.body ?? {}),
  };
  const key = apiKey(o);
  const res = await fetch(`${(o.baseUrl ?? DEFAULT_BASE.openai)!.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify(body),
    signal: ctx.signal,
  });
  let output = '';
  let usage: Record<string, unknown> | undefined;
  let finishReason: string | undefined;
  let model: string | undefined;
  for await (const chunk of sse(res, ctx.signal)) {
    const choice = (chunk.choices as { delta?: { content?: string }; finish_reason?: string }[] | undefined)?.[0];
    const delta = choice?.delta?.content;
    if (delta) {
      output += delta;
      ctx.onChunk(delta);
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    if (chunk.usage) usage = chunk.usage as Record<string, unknown>;
    if (typeof chunk.model === 'string') model = chunk.model;
  }
  const inputTokens = usage?.prompt_tokens as number | undefined;
  const outputTokens = usage?.completion_tokens as number | undefined;
  const details = usage?.completion_tokens_details as { reasoning_tokens?: number } | undefined;
  const cached = (usage?.prompt_tokens_details as { cached_tokens?: number } | undefined)?.cached_tokens ?? 0;
  const parts: CloudUsagePart[] = usage
    ? [{ model: model ?? spec.model, inputTokens: (inputTokens ?? 0) - cached, outputTokens: outputTokens ?? 0, cacheReadInputTokens: cached }]
    : [];
  return {
    output,
    inputTokens,
    outputTokens,
    tokenCountSource: usage ? 'reported' : undefined,
    extra: { finishReason, servedBy: model, thinkingTokens: details?.reasoning_tokens, usage: parts, costUsd: costOf(o.prices, parts) },
  };
}

const RUN = { anthropic: runAnthropic, gemini: runGemini, openai: runOpenAI } satisfies Record<CloudProvider, unknown>;

export const cloudAdapter: BackendAdapter = {
  kind: 'cloud',
  tasks: BACKEND_TASKS.cloud,
  async availability(spec) {
    const o = cloudOptions(spec);
    if (!(o.provider in RUN)) return { availability: 'unavailable', reason: `cloud backend needs options.provider: ${Object.keys(RUN).join(', ')}` };
    if (!spec.model) return { availability: 'unavailable', reason: 'cloud backend needs a model id' };
    if ('apiKey' in (spec.options ?? {})) {
      return { availability: 'unavailable', reason: 'put the API key in an environment variable (options.apiKeyEnv), not in options: options are saved in the run file' };
    }
    if (o.provider === 'anthropic') {
      try {
        await import('@anthropic-ai/sdk');
      } catch (err) {
        return { availability: 'unavailable', reason: `Claude needs the @anthropic-ai/sdk package in your project (${errorMessage(err).split('\n')[0]})` };
      }
      if (!apiKey(o) && !hasAnthropicProfile()) {
        return { availability: 'unavailable', reason: `no Claude credentials: set ${o.apiKeyEnv ?? 'ANTHROPIC_API_KEY'} (or run \`ant auth login\`)` };
      }
    } else if (!apiKey(o) && !(o.provider === 'openai' && o.baseUrl)) {
      return { availability: 'unavailable', reason: `no API key: set ${o.apiKeyEnv ?? DEFAULT_KEY_ENV[o.provider][0]}` };
    }
    return { availability: 'available' };
  },
  async load(spec): Promise<LoadedBackend> {
    const o = cloudOptions(spec);
    const run = RUN[o.provider];
    return {
      info: { model: spec.model, device: 'cloud', details: { provider: o.provider, ...(o.effort ? { effort: o.effort } : {}), ...(o.baseUrl ? { baseUrl: o.baseUrl } : {}) } },
      run: (request, ctx) => run(spec, o, request, ctx),
      async dispose() {},
    };
  },
};
