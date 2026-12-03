import { ForgeHttpError } from '@forge-fr/http';

export type AiStreamErrorCode =
  | 'AI_STREAM_PARSE_ERROR'
  | 'AI_STREAM_ABORTED'
  | 'AI_STRUCTURED_OUTPUT_ERROR'
  | 'AI_TOOL_EXECUTION_ERROR'
  | 'AI_MAX_STEPS_EXCEEDED';

export class AiStreamError extends ForgeHttpError {
  public constructor(
    message: string,
    code: AiStreamErrorCode = 'AI_STREAM_PARSE_ERROR',
    statusCode = 502,
    details?: Record<string, unknown>,
    cause?: unknown,
  ) {
    super(message, {
      code,
      statusCode,
      expose: false,
      ...(details !== undefined ? { details } : {}),
      ...(cause !== undefined ? { cause } : {}),
    });
    this.name = 'AiStreamError';
  }
}

export interface AiTokenUsage {
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
}

export type AiFinishReason =
  | 'stop'
  | 'length'
  | 'tool-calls'
  | 'content-filter'
  | 'error'
  | 'unknown';

export interface AiToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: unknown;
}

export interface AiToolResult {
  readonly id: string;
  readonly name: string;
  readonly result: unknown;
  readonly isError?: boolean;
}

export type AiStreamEvent =
  | { readonly type: 'start'; readonly id?: string; readonly model?: string }
  | { readonly type: 'text-delta'; readonly text: string }
  | { readonly type: 'reasoning-delta'; readonly text: string }
  | { readonly type: 'tool-call'; readonly toolCall: AiToolCall }
  | { readonly type: 'tool-result'; readonly toolResult: AiToolResult }
  | { readonly type: 'data'; readonly value: unknown }
  | { readonly type: 'usage'; readonly usage: AiTokenUsage }
  | { readonly type: 'error'; readonly message: string; readonly code?: string }
  | {
      readonly type: 'finish';
      readonly finishReason: AiFinishReason;
      readonly usage?: AiTokenUsage;
    };

export type AiEventSource = AsyncIterable<AiStreamEvent> | Iterable<AiStreamEvent>;

export interface AiStreamSummary {
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: readonly AiToolCall[];
  readonly toolResults: readonly AiToolResult[];
  readonly data: readonly unknown[];
  readonly usage?: AiTokenUsage;
  readonly finishReason: AiFinishReason;
}

export interface AiStreamLifecycleHooks {
  readonly onStart?: (meta: { readonly id?: string; readonly model?: string }) => Promise<void> | void;
  readonly onFinish?: (summary: AiStreamSummary) => Promise<void> | void;
  readonly onError?: (error: unknown) => Promise<void> | void;
}
