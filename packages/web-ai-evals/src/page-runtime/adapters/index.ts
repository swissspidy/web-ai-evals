import type { BackendKind } from '../../core/index.js';
import { mockAdapter } from '../../backends/mock.js';
import { decisionAdapter } from './decision.js';
import { promptApiAdapter } from './prompt-api.js';
import { summarizerAdapter, translatorAdapter } from './task-apis.js';
import { transformersAdapter } from './transformers.js';
import type { BackendAdapter } from './types.js';
import { webllmAdapter } from './webllm.js';

export const adapters: Record<BackendKind, BackendAdapter> = {
  'prompt-api': promptApiAdapter,
  summarizer: summarizerAdapter,
  translator: translatorAdapter,
  decision: decisionAdapter,
  webllm: webllmAdapter,
  transformers: transformersAdapter,
  mock: mockAdapter,
};

export type { BackendAdapter, LoadedBackend } from './types.js';
