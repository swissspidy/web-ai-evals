import { matchLabel, renderPrompt, type BackendSpec } from '../core/index.js';
import { stripReasoning } from './execute.js';
import type { LoadContext, LoadedBackend } from './types.js';

/**
 * Transformers.js pipeline logic shared by the in-page adapter (ONNX Runtime
 * Web on WebGPU/Wasm) and the native adapter (ONNX Runtime for Node on the
 * CPU). Sharing it means prompts, chat templates, generation options and token
 * counting are identical on both sides, so any difference in the outputs comes
 * from the runtime, not from the harness.
 *
 * `options.pipeline` selects the pipeline: 'text-generation' (default, chat
 * models), 'summarization', 'translation', 'text2text-generation' or
 * 'zero-shot-classification'.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TransformersModule = any;

export const TRANSFORMERS_TASKS = ['generate', 'summarize', 'write', 'rewrite', 'translate', 'classify', 'extract', 'decide'] as const;

/** A device or dtype: one value, or a per-component map (e.g. `{ encoder_model: 'fp32', decoder_model_merged: 'q4' }`). */
export type PerComponent = string | Record<string, string>;

/**
 * Device and dtype the pipeline will actually use: `options.pipelineOptions`
 * overrides the spec, the spec overrides the runtime default. Per-component
 * maps are passed through unchanged, and so is an explicit 'auto', so
 * Transformers.js picks the device.
 */
export function effectiveTransformersOptions(spec: BackendSpec, defaults: { device: string; dtype?: string }): { device: PerComponent; dtype: PerComponent } {
  const overrides = (spec.options?.pipelineOptions ?? {}) as { device?: unknown; dtype?: unknown };
  const given = (v: unknown): v is PerComponent => typeof v === 'string' || (!!v && typeof v === 'object' && !Array.isArray(v));
  const device = given(overrides.device) ? overrides.device : (spec.device ?? defaults.device);
  const dtype = given(overrides.dtype) ? overrides.dtype : (spec.dtype ?? defaults.dtype ?? 'q4');
  return { device, dtype };
}

/** Every value of a device or dtype setting. */
export const componentValues = (v: PerComponent): string[] => (typeof v === 'string' ? [v] : Object.values(v));

/** A device or dtype as recorded in run files: the value, or the map as JSON. */
export const describeComponents = (v: PerComponent): string => (typeof v === 'string' ? v : JSON.stringify(v));

export async function createTransformersBackend(
  t: TransformersModule,
  spec: BackendSpec,
  ctx: LoadContext,
  defaults: { device: string; dtype?: string },
): Promise<LoadedBackend> {
  const kind = (spec.options?.pipeline as string | undefined) ?? 'text-generation';
  const { device, dtype } = effectiveTransformersOptions(spec, defaults);
  const pipe = await (t.pipeline as (...args: unknown[]) => Promise<any>)(kind, spec.model, {
    ...(spec.options?.pipelineOptions as Record<string, unknown> | undefined),
    device,
    dtype,
    // 'progress_total' aggregates all files; per-file 'progress' events would hit 100% on small files first.
    progress_callback: (p: { status: string; progress?: number; loaded?: number; total?: number; name?: string }) => {
      if (p.status !== 'progress_total' || p.progress === undefined) return;
      ctx.onProgress({ progress: p.progress / 100, loadedBytes: p.loaded, totalBytes: p.total, file: p.name });
    },
  });
  const tokenizer = pipe.tokenizer;
  const countTokens = async (text: string) => {
    try {
      return tokenizer ? (tokenizer.encode(text) as number[]).length : undefined;
    } catch {
      return undefined;
    }
  };

  return {
    info: { model: spec.model, dtype: describeComponents(dtype), device: describeComponents(device), details: { pipeline: kind, transformersVersion: t.env.version } },
    countTokens,
    async run(request, rctx) {
      const gen = { ...spec.generation, ...request.generation };
      const { input, task } = request;

      if (kind === 'zero-shot-classification') {
        const labels = input.labels ?? task.labels ?? [];
        const res = await pipe(input.text, labels);
        return { output: res.labels[0], extra: { scores: Object.fromEntries(res.labels.map((l: string, i: number) => [l, res.scores[i]])) } };
      }

      let tokens = 0;
      const streamer = tokenizer
        ? new t.TextStreamer(tokenizer, {
            skip_prompt: true,
            skip_special_tokens: true,
            callback_function: (text: string) => rctx.onChunk(text),
            token_callback_function: () => {
              tokens++;
              rctx.onToken?.();
            },
          })
        : undefined;
      const stopping = new t.InterruptableStoppingCriteria();
      const onAbort = () => stopping.interrupt();
      rctx.signal.addEventListener('abort', onAbort, { once: true });
      const genOptions: Record<string, unknown> = {
        max_new_tokens: gen.maxTokens ?? 256,
        do_sample: (gen.temperature ?? 0) > 0,
        temperature: gen.temperature,
        top_k: gen.topK,
        top_p: gen.topP,
        streamer,
        stopping_criteria: stopping,
      };
      try {
        let output: string;
        if (kind === 'text-generation') {
          const messages = [
            ...(task.system ? [{ role: 'system', content: task.system }] : []),
            { role: 'user', content: renderPrompt(task, input) },
          ];
          // Reasoning models (Qwen3 and others) think before answering unless the chat template is
          // told not to; evals measure the answer, so thinking is off unless options.thinking is set.
          const res = await pipe(messages, { ...genOptions, tokenizer_encode_kwargs: { enable_thinking: spec.options?.thinking === true } });
          const generated = res[0].generated_text;
          output = Array.isArray(generated) ? generated.at(-1).content : String(generated);
        } else if (kind === 'translation') {
          const res = await pipe(input.text, { ...genOptions, src_lang: input.sourceLanguage, tgt_lang: input.targetLanguage });
          output = res[0].translation_text;
        } else if (kind === 'summarization') {
          const res = await pipe(input.text, genOptions);
          output = res[0].summary_text;
        } else {
          const res = await pipe(renderPrompt(task, input), genOptions);
          output = res[0].generated_text;
        }
        // Drop reasoning first, so a label mentioned while thinking isn't taken as the answer.
        output = stripReasoning(output);
        if (task.type === 'classify' && input.labels) output = matchLabel(output, input.labels) ?? output;
        // The token callback counts every generated token, EOS included.
        return { output, outputTokens: tokens || undefined, tokenCountSource: tokens ? 'reported' : undefined };
      } finally {
        rctx.signal.removeEventListener('abort', onAbort);
      }
    },
    async dispose() {
      await pipe.dispose?.();
    },
  };
}
