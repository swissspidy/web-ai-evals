import { BACKEND_TASKS, renderPrompt } from '../../core/index.js';
import type { BackendAdapter, LoadedBackend } from './types.js';
import { errorMessage } from './types.js';

/**
 * WebLLM (MLC) on WebGPU. https://github.com/mlc-ai/web-llm
 * Loaded lazily: the bundle is large and only needed when a WebLLM backend runs.
 */
const loadWebLLM = () => import('@mlc-ai/web-llm');

const LOGPROB_STEPS = 8;
const round = (x: number) => Math.round(x * 1000) / 1000;

/**
 * WebLLM 0.2.89 implements `extra_body.enable_thinking: false` by prepending a
 * hardcoded `<think>\n\n</think>\n\n` to the assistant turn (its own docs limit
 * it to Qwen3 and MiniCPM5). Sending it to other models such as Gemma 4
 * corrupts their prompt and degrades outputs.
 */
function usesThinkBlock(model: string): boolean {
  const name = model.split('/').at(-1) ?? model;
  return /^(qwen3|minicpm5)/i.test(name);
}

export const webllmAdapter: BackendAdapter = {
  kind: 'webllm',
  tasks: BACKEND_TASKS.webllm,

  async availability(spec) {
    if (!spec.model) return { availability: 'unavailable', reason: 'webllm backend needs a model id' };
    if (!('gpu' in navigator)) return { availability: 'unavailable', reason: 'WebGPU is not available (navigator.gpu missing)' };
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
    if (!adapter) return { availability: 'unavailable', reason: 'navigator.gpu.requestAdapter() returned null' };
    try {
      const webllm = await loadWebLLM();
      const record = webllm.prebuiltAppConfig.model_list.find((m) => m.model_id === spec.model);
      if (!record && !spec.options?.appConfig) {
        return { availability: 'unavailable', reason: `model "${spec.model}" is not in WebLLM prebuiltAppConfig` };
      }
      // Some f16 records (e.g. gemma3-1b-it-q4f16_1) do not declare shader-f16 although they need it.
      const required = new Set(record?.required_features ?? []);
      if (/q\df16/.test(spec.model)) required.add('shader-f16');
      const missing = [...required].filter((f) => !adapter.features.has(f as GPUFeatureName));
      if (missing.length) return { availability: 'unavailable', reason: `GPU adapter lacks required features: ${missing.join(', ')}` };
      const cached = await webllm.hasModelInCache(spec.model).catch(() => false);
      return { availability: cached ? 'available' : 'downloadable' };
    } catch (err) {
      return { availability: 'unavailable', reason: errorMessage(err) };
    }
  },

  async load(spec, task, ctx): Promise<LoadedBackend> {
    const webllm = await loadWebLLM();
    const model = spec.model!;
    // `options.chatOpts` overrides the model's mlc-chat-config.json (WebLLM applies it last).
    const chatOpts = spec.options?.chatOpts as Record<string, unknown> | undefined;
    const engine = await webllm.CreateMLCEngine(
      model,
      {
        appConfig: spec.options?.appConfig as never,
        initProgressCallback: (report) => ctx.onProgress({ progress: report.progress, text: report.text }),
      },
      chatOpts as never,
    );
    const record = webllm.prebuiltAppConfig.model_list.find((m) => m.model_id === model);
    const thinking = spec.options?.thinking as boolean | undefined;
    const enableThinking = thinking !== undefined ? thinking : usesThinkBlock(model) ? false : undefined;
    return {
      info: {
        model,
        modelVersion: webllm.modelVersion,
        dtype: /-(q\d+f\d+(?:_\d+)?)-MLC/.exec(model)?.[1],
        device: 'webgpu',
        details: {
          vramRequiredMB: record?.vram_required_MB,
          modelLib: record?.model_lib,
          lowResourceRequired: record?.low_resource_required,
          chatOpts,
          ...(enableThinking !== undefined ? { enableThinking } : {}),
        },
      },
      async countTokens(text) {
        try {
          return typeof engine.tokenize === 'function' ? (await engine.tokenize(text)).length : undefined;
        } catch {
          return undefined;
        }
      },
      async run(request, rctx) {
        await engine.resetChat();
        const messages: { role: 'system' | 'user'; content: string }[] = [];
        if (request.task.system) messages.push({ role: 'system', content: request.task.system });
        messages.push({ role: 'user', content: renderPrompt(request.task, request.input) });
        const gen = { ...spec.generation, ...request.generation };
        const schema = request.input.schema ?? request.task.responseSchema;
        // `options.logprobs: 1-5` records the first sampled tokens with their top alternatives (slower).
        // WebLLM computes them after temperature, so at temperature 0 they are one-hot.
        const topLogprobs = spec.options?.logprobs as number | undefined;
        const onAbort = () => engine.interruptGenerate();
        rctx.signal.addEventListener('abort', onAbort, { once: true });
        try {
          const stream = await engine.chat.completions.create({
            messages,
            stream: true,
            stream_options: { include_usage: true },
            max_tokens: gen.maxTokens ?? 256,
            // Only send enable_thinking to models that use <think> blocks (or when explicitly set).
            ...(enableThinking !== undefined ? { extra_body: { enable_thinking: enableThinking } } : {}),
            temperature: gen.temperature ?? 0,
            top_p: gen.topP,
            response_format: schema && spec.options?.responseFormat !== false ? { type: 'json_object', schema: JSON.stringify(schema) } : undefined,
            ...(topLogprobs !== undefined && { logprobs: true, top_logprobs: topLogprobs }),
          });
          let output = '';
          let usage: Record<string, unknown> | undefined;
          let finishReason: string | undefined;
          const steps: { token: string; logprob: number; top: [string, number][] }[] = [];
          for await (const chunk of stream) {
            const choice = chunk.choices[0];
            const delta = choice?.delta?.content ?? '';
            if (delta) {
              output += delta;
              rctx.onChunk(delta);
            }
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            // The prefill chunk carries the first sampled token even when it is a stop token.
            for (const lp of choice?.logprobs?.content ?? []) {
              if (steps.length < LOGPROB_STEPS) steps.push({ token: lp.token, logprob: round(lp.logprob), top: (lp.top_logprobs ?? []).map((t) => [t.token, round(t.logprob)]) });
            }
            if (chunk.usage) usage = chunk.usage as unknown as Record<string, unknown>;
          }
          return {
            output,
            outputTokens: usage?.completion_tokens as number | undefined,
            inputTokens: usage?.prompt_tokens as number | undefined,
            tokenCountSource: usage ? 'reported' : undefined,
            extra: {
              finishReason,
              ...(usage?.extra ? { webllm: usage.extra } : {}),
              ...(steps.length ? { logprobs: steps } : {}),
            },
          };
        } finally {
          rctx.signal.removeEventListener('abort', onAbort);
        }
      },
      async dispose() {
        await engine.unload();
      },
    };
  },
};
