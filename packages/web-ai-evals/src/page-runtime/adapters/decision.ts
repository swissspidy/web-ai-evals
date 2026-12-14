import { BACKEND_TASKS, type AvailabilityReport, type BackendSpec, type DecisionQuestion, type ExampleInput, type TaskDefinition } from '../../core/index.js';
import { errorMessage, g, type BackendAdapter, type LoadedBackend } from './types.js';

/**
 * Decisions API (`DecisionModel`): single-pass, on-device scoring of
 * developer-defined questions (boolean / choice / score), with calibrated
 * probabilities and a confidence per question.
 * https://github.com/explainers-by-googlers/decisions-api
 *
 * In Chrome 158 it is behind chrome://flags/#decisions-api (the `decisions`
 * preset enables just the `AIDecisionModelAPI` feature). `options.backend`
 * selects the DevTrial backend: 'embedding-gemma-v1' (the default) or
 * 'language-model' (scores the options with the Prompt API's model).
 *
 * Serves `decide` tasks (the task's questions) and `classify` tasks (one choice
 * question over the labels). The structured result is kept in `extra.decision`
 * so scorers can use the probabilities.
 */

/** Question id used when a classify task is asked as a single choice question. */
export const CLASSIFY_QUESTION_ID = 'label';

function questionsFor(task: TaskDefinition, input?: ExampleInput): DecisionQuestion[] {
  if (task.type === 'decide') return task.questions ?? [];
  const labels = input?.labels ?? task.labels ?? [];
  return [
    {
      id: CLASSIFY_QUESTION_ID,
      type: 'choice',
      prompt: task.prompt && !task.prompt.includes('{{') ? task.prompt : 'Which label best describes the text?',
      options: labels.map((label) => ({ label, ...(task.labelDescriptions?.[label] ? { description: task.labelDescriptions[label] } : {}) })),
    },
  ];
}

function effectiveDecisionBackend(spec: BackendSpec): string | undefined {
  const create = spec.options?.create as Record<string, unknown> | undefined;
  const raw = create && 'devTrialBackend' in create ? create.devTrialBackend : spec.options?.backend;
  return typeof raw === 'string' && raw ? raw : undefined;
}

function schemaFor(spec: BackendSpec, task: TaskDefinition, input?: ExampleInput): Record<string, unknown> {
  const languages = (spec.options?.inputLanguages as string[] | undefined) ?? ['en'];
  return {
    expectedInputs: [{ type: 'text', languages }],
    questions: questionsFor(task, input).map((q) => ({
      id: q.id,
      type: q.type,
      prompt: q.prompt,
      ...(q.type === 'boolean' ? {} : { options: q.options ?? [] }),
    })),
    ...(spec.options?.backend ? { devTrialBackend: spec.options.backend } : {}),
    ...(spec.options?.create as Record<string, unknown> | undefined),
  };
}

export const decisionAdapter: BackendAdapter = {
  kind: 'decision',
  tasks: BACKEND_TASKS.decision,

  async availability(spec, task): Promise<AvailabilityReport> {
    if (typeof g.DecisionModel === 'undefined') {
      return { availability: 'unavailable', reason: 'DecisionModel global is not defined (enable the `decisions` preset or chrome://flags/#decisions-api)' };
    }
    if (task.type === 'decide' && !task.questions?.length) return { availability: 'unavailable', reason: 'decide task has no questions' };
    try {
      const availability = await g.DecisionModel.availability(schemaFor(spec, task));
      if (availability !== 'unavailable') return { availability };
      // Chrome 158–159: the language-model backend is unavailable while the on-device model runs
      // on the GPU (Apple M4 Pro) and available on Chrome's CPU backend (Linux, and the same Mac).
      const hint = effectiveDecisionBackend(spec) === 'language-model' ? '; the language-model backend needs Chrome\'s CPU backend: add the `force-cpu` preset' : '';
      return { availability, reason: `DecisionModel.availability() returned "unavailable"${hint}` };
    } catch (err) {
      return { availability: 'unavailable', reason: errorMessage(err) };
    }
  },

  async load(spec, task, ctx): Promise<LoadedBackend> {
    // One model per distinct schema: classify examples can bring their own labels.
    const models = new Map<string, Promise<any>>();
    const get = (input?: ExampleInput) => {
      const schema = schemaFor(spec, task, input);
      const key = JSON.stringify(schema);
      if (!models.has(key)) {
        const created: Promise<any> = g.DecisionModel.create({
          ...schema,
          signal: ctx.signal,
          monitor(m: EventTarget) {
            m.addEventListener('downloadprogress', (e) => ctx.onProgress({ progress: (e as ProgressEvent).loaded }));
          },
        });
        created.catch(() => models.delete(key));
        models.set(key, created);
      }
      return models.get(key)!;
    };
    const first = await get();
    const backend = effectiveDecisionBackend(spec);
    return {
      info: {
        model: `DecisionModel (${backend ?? 'default backend'})`,
        details: { backend: backend ?? 'default', preference: first.preference, inputQuota: first.inputQuota },
      },
      async run(request, rctx) {
        const model = await get(request.input);
        const text = request.input.context ? `${request.input.context}\n\n${request.input.text}` : request.input.text;
        const result: Record<string, { label: string; confidence?: number; probabilities?: Record<string, number>; expectedScore?: number; score?: number }> =
          await model.decide(text, { signal: rctx.signal });
        const labels = Object.fromEntries(Object.entries(result).map(([id, r]) => [id, r.label]));
        const output = request.task.type === 'classify' ? (labels[CLASSIFY_QUESTION_ID] ?? '') : JSON.stringify(labels);
        // Not streamed: the whole answer arrives at once, so it is also the first output.
        rctx.onChunk(output);
        return { output, extra: { decision: result } };
      },
      async dispose() {
        for (const m of models.values()) (await m.catch(() => undefined))?.destroy?.();
      },
    };
  },
};
