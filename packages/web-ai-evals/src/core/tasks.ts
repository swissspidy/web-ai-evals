import type { BackendKind, TaskType } from './types.js';

const GENERAL: TaskType[] = ['generate', 'summarize', 'write', 'rewrite', 'translate', 'classify', 'extract', 'decide'];

/**
 * The task types each backend kind can run. The adapters use this table, and the runner
 * uses it to know which cells a browser has to run without launching it.
 */
export const BACKEND_TASKS: Record<BackendKind, readonly TaskType[]> = {
  'prompt-api': GENERAL,
  summarizer: ['summarize'],
  writer: ['write'],
  rewriter: ['rewrite'],
  translator: ['translate'],
  classifier: ['classify'],
  decision: ['decide', 'classify'],
  webllm: GENERAL,
  transformers: GENERAL,
  cloud: GENERAL,
  mock: GENERAL,
};

/** Whether a backend kind can run a task type at all (no model is touched). */
export const supportsTask = (kind: BackendKind, type: TaskType): boolean => BACKEND_TASKS[kind]?.includes(type) ?? false;
