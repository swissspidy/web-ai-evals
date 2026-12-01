import type {
  AvailabilityReport,
  BackendKind,
  BackendSpec,
  ModelInfo,
  ProgressEvent,
  TaskDefinition,
  TaskRequest,
  TaskType,
  TokenCountSource,
} from '../core/index.js';

/**
 * The adapter contract shared by the in-page runtime and the native (Node)
 * runtime. Everything in `backends/` must run in both: no DOM, no Node APIs.
 */

export interface LoadContext {
  signal: AbortSignal;
  onProgress(event: ProgressEvent): void;
}

export interface RunContext {
  signal: AbortSignal;
  /** Report a streamed delta (only the new text). */
  onChunk(delta: string): void;
  /**
   * Report that one output token was generated, for backends that know token
   * boundaries. Decode throughput is then measured between token events
   * instead of between text chunks.
   */
  onToken?(): void;
}

export interface BackendRunResult {
  output: string;
  outputTokens?: number;
  inputTokens?: number;
  tokenCountSource?: TokenCountSource;
  extra?: Record<string, unknown>;
}

export interface LoadedBackend {
  info: ModelInfo;
  run(request: TaskRequest, ctx: RunContext): Promise<BackendRunResult>;
  /** Count tokens of a text with the backend's tokenizer, outside the timed region. */
  countTokens?(text: string): Promise<number | undefined>;
  dispose(): Promise<void>;
}

export interface BackendAdapter {
  kind: BackendKind;
  /** Task types this adapter can serve. */
  tasks: readonly TaskType[];
  /** Never throws: unsupported environments return `unavailable` with a reason. */
  availability(spec: BackendSpec, task: TaskDefinition): Promise<AvailabilityReport>;
  load(spec: BackendSpec, task: TaskDefinition, ctx: LoadContext): Promise<LoadedBackend>;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message);
  return String(err);
}
