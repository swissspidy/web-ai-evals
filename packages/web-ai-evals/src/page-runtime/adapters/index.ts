import type { BackendKind } from '../../core/index.js';
import { mockAdapter } from '../../backends/mock.js';
import { decisionAdapter } from './decision.js';
import { promptApiAdapter } from './prompt-api.js';
import { classifierAdapter, rewriterAdapter, summarizerAdapter, translatorAdapter, writerAdapter } from './task-apis.js';
import { transformersAdapter } from './transformers.js';
import type { BackendAdapter } from './types.js';
import { webllmAdapter } from './webllm.js';

/** In-page adapters. Cloud backends run outside the page (runtime "cloud"). */
export const adapters: Partial<Record<BackendKind, BackendAdapter>> = {
  'prompt-api': promptApiAdapter,
  summarizer: summarizerAdapter,
  writer: writerAdapter,
  rewriter: rewriterAdapter,
  translator: translatorAdapter,
  classifier: classifierAdapter,
  decision: decisionAdapter,
  webllm: webllmAdapter,
  transformers: transformersAdapter,
  mock: mockAdapter,
};

export type { BackendAdapter, LoadedBackend } from './types.js';
