import { BACKEND_TASKS, type AvailabilityReport, type BackendSpec, type TaskDefinition } from '../../core/index.js';
import { errorMessage, g, pipeStream, type BackendAdapter, type LoadedBackend } from './types.js';

/**
 * Summarizer API.
 * https://github.com/webmachinelearning/writing-assistance-apis
 */
function summarizerOptions(spec: BackendSpec, task: TaskDefinition): Record<string, unknown> {
  const outputLanguage = (spec.options?.outputLanguage as string | undefined) ?? 'en';
  return {
    expectedInputLanguages: (spec.options?.inputLanguages as string[] | undefined) ?? ['en'],
    outputLanguage,
    ...task.apiOptions,
    ...(spec.options?.create as Record<string, unknown> | undefined),
  };
}

export const summarizerAdapter: BackendAdapter = {
  kind: 'summarizer',
  tasks: BACKEND_TASKS.summarizer,
  async availability(spec, task): Promise<AvailabilityReport> {
    if (typeof g.Summarizer === 'undefined') return { availability: 'unavailable', reason: 'Summarizer global is not defined' };
    try {
      return { availability: await g.Summarizer.availability(summarizerOptions(spec, task)) };
    } catch (err) {
      return { availability: 'unavailable', reason: errorMessage(err) };
    }
  },
  async load(spec, task, ctx): Promise<LoadedBackend> {
    const instance = await g.Summarizer.create({
      ...summarizerOptions(spec, task),
      signal: ctx.signal,
      monitor(m: EventTarget) {
        m.addEventListener('downloadprogress', (e) => ctx.onProgress({ progress: (e as ProgressEvent).loaded }));
      },
    });
    // measureInputUsage includes the API's built-in prompt template (e.g. ~464 tokens for
    // Chrome's Summarizer, ~117 for Edge's). Edge's Summarizer omits its template wrapper
    // for '' (38 vs 118 for 'a'), so fall back to `measure('a') - 1` when a single-character
    // probe jumps by more than 2 tokens over ''.
    let overhead: Promise<number> | undefined;
    const framingOverhead = () =>
      (overhead ??= (async () => {
        try {
          const empty = await (instance.measureInputUsage('') as Promise<number>);
          const base = Number.isFinite(empty) && empty > 0 ? empty : 0;
          const one = await (instance.measureInputUsage('a') as Promise<number>).catch(() => NaN);
          return Number.isFinite(one) && one > base + 2 ? one - 1 : base;
        } catch {
          return 0;
        }
      })());
    return {
      info: { details: { inputQuota: instance.inputQuota, ...summarizerOptions(spec, task) } },
      async run(request, rctx) {
        const opts: Record<string, unknown> = { signal: rctx.signal };
        if (request.input.context) opts.context = request.input.context;
        const output = await pipeStream(instance.summarizeStreaming(request.input.text, opts), rctx);
        return { output };
      },
      async countTokens(text) {
        try {
          const empty = await framingOverhead();
          const total = await instance.measureInputUsage(text);
          return Number.isFinite(total) ? Math.max(0, total - empty) : undefined;
        } catch {
          return undefined;
        }
      },
      async dispose() {
        instance.destroy();
      },
    };
  },
};

/**
 * Translator API. One translator per language pair, created lazily and cached.
 * https://github.com/webmachinelearning/translation-api
 */
export const translatorAdapter: BackendAdapter = {
  kind: 'translator',
  tasks: BACKEND_TASKS.translator,
  async availability(_spec, task) {
    if (typeof g.Translator === 'undefined') return { availability: 'unavailable', reason: 'Translator global is not defined' };
    if (!task.sourceLanguage || !task.targetLanguage) {
      return { availability: 'unavailable', reason: 'translate task needs sourceLanguage and targetLanguage' };
    }
    try {
      return { availability: await g.Translator.availability({ sourceLanguage: task.sourceLanguage, targetLanguage: task.targetLanguage }) };
    } catch (err) {
      return { availability: 'unavailable', reason: errorMessage(err) };
    }
  },
  async load(_spec, task, ctx) {
    const translators = new Map<string, Promise<any>>();
    const get = (source: string, target: string) => {
      const key = `${source}>${target}`;
      if (!translators.has(key)) {
        const created: Promise<any> = g.Translator.create({
          sourceLanguage: source,
          targetLanguage: target,
          monitor(m: EventTarget) {
            m.addEventListener('downloadprogress', (e) => ctx.onProgress({ progress: (e as ProgressEvent).loaded }));
          },
        });
        // A failed create() must not poison later examples (or retries) for this pair.
        created.catch(() => translators.delete(key));
        translators.set(key, created);
      }
      return translators.get(key)!;
    };
    if (task.sourceLanguage && task.targetLanguage) await get(task.sourceLanguage, task.targetLanguage);
    return {
      info: { details: { sourceLanguage: task.sourceLanguage, targetLanguage: task.targetLanguage } },
      async run(request, rctx) {
        const { sourceLanguage, targetLanguage } = request.input;
        if (!sourceLanguage || !targetLanguage) throw new Error('translate example needs sourceLanguage and targetLanguage');
        const translator = await get(sourceLanguage, targetLanguage);
        const output = await pipeStream(translator.translateStreaming(request.input.text, { signal: rctx.signal }), rctx);
        return { output };
      },
      async dispose() {
        for (const t of translators.values()) (await t.catch(() => undefined))?.destroy?.();
      },
    };
  },
};
