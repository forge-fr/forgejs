import { formatSseEvent } from '@forge-fr/http';
import type {
  AiEventSource,
  AiFinishReason,
  AiStreamEvent,
  AiStreamLifecycleHooks,
  AiStreamSummary,
  AiTokenUsage,
  AiToolCall,
  AiToolResult,
} from './types.js';

const utf8Encoder = new TextEncoder();

export interface AiStreamResponseOptions extends AiStreamLifecycleHooks {
  readonly status?: number;
  readonly headers?: HeadersInit;
  readonly signal?: AbortSignal;
  /** Optional SSE keep-alive comment interval in ms (e.g. 15_000). Disabled by default. */
  readonly heartbeatMs?: number;
}

export interface OpenAiCompatibleSseResponseOptions extends AiStreamResponseOptions {
  readonly model: string;
  readonly id?: string;
  readonly created?: number;
}

function createSummaryAccumulator() {
  let text = '';
  let reasoning = '';
  const toolCalls: AiToolCall[] = [];
  const toolResults: AiToolResult[] = [];
  const data: unknown[] = [];
  let usage: AiTokenUsage | undefined;
  let finishReason: AiFinishReason = 'stop';

  return {
    record(event: AiStreamEvent): void {
      switch (event.type) {
        case 'text-delta':
          text += event.text;
          break;
        case 'reasoning-delta':
          reasoning += event.text;
          break;
        case 'tool-call':
          toolCalls.push(event.toolCall);
          break;
        case 'tool-result':
          toolResults.push(event.toolResult);
          break;
        case 'data':
          data.push(event.value);
          break;
        case 'usage':
          usage = event.usage;
          break;
        case 'error':
          finishReason = 'error';
          break;
        case 'finish':
          finishReason = event.finishReason;
          if (event.usage) usage = event.usage;
          break;
        case 'start':
          break;
      }
    },
    toSummary(): AiStreamSummary {
      return {
        text,
        reasoning,
        toolCalls,
        toolResults,
        data,
        ...(usage !== undefined ? { usage } : {}),
        finishReason,
      };
    },
  };
}

function createManagedReadableStream(
  source: AiEventSource,
  encodeEvent: (event: AiStreamEvent) => string | null,
  options: AiStreamResponseOptions & {
    readonly onDoneChunk?: () => string | null;
    readonly onErrorChunk?: (error: unknown) => string | null;
    readonly heartbeatChunk?: string;
  },
): ReadableStream<Uint8Array> {
  const accumulator = createSummaryAccumulator();
  let iterator: AsyncIterator<AiStreamEvent> | Iterator<AiStreamEvent> | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = async (): Promise<void> => {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (iterator && typeof iterator.return === 'function') {
      try {
        await iterator.return();
      } catch {
        // Ignore cleanup errors
      }
    }
    iterator = null;
  };

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueueStr = (chunk: string | null): void => {
        if (closed || !chunk) return;
        controller.enqueue(utf8Encoder.encode(chunk));
      };

      const onAbort = (): void => {
        if (closed) return;
        closed = true;
        void cleanup();
        try {
          controller.close();
        } catch {
          // Ignore already-closed controller
        }
      };

      if (options.signal) {
        if (options.signal.aborted) {
          onAbort();
          return;
        }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      if (options.heartbeatMs && options.heartbeatMs > 0 && options.heartbeatChunk) {
        heartbeatTimer = setInterval(() => {
          enqueueStr(options.heartbeatChunk ?? null);
        }, options.heartbeatMs);
      }

      try {
        iterator =
          Symbol.asyncIterator in source
            ? source[Symbol.asyncIterator]()
            : source[Symbol.iterator]();

        let startedHookCalled = false;
        while (!closed) {
          const next = await iterator.next();
          if (next.done || closed) break;
          const event = next.value;
          accumulator.record(event);

          if (!startedHookCalled && event.type === 'start') {
            startedHookCalled = true;
            await options.onStart?.({
              ...(event.id !== undefined ? { id: event.id } : {}),
              ...(event.model !== undefined ? { model: event.model } : {}),
            });
          }

          enqueueStr(encodeEvent(event));
        }

        if (!closed) {
          enqueueStr(options.onDoneChunk ? options.onDoneChunk() : null);
          closed = true;
          await cleanup();
          await options.onFinish?.(accumulator.toSummary());
          controller.close();
        }
      } catch (err) {
        await options.onError?.(err);
        if (!closed) {
          const errChunk = options.onErrorChunk ? options.onErrorChunk(err) : null;
          if (errChunk) {
            enqueueStr(errChunk);
          }
          closed = true;
          await cleanup();
          try {
            controller.close();
          } catch {
            // Ignore
          }
        }
      } finally {
        if (options.signal) {
          options.signal.removeEventListener('abort', onAbort);
        }
      }
    },

    async cancel() {
      closed = true;
      await cleanup();
    },
  });
}

function buildStreamingHeaders(defaults: Record<string, string>, extra?: HeadersInit): Headers {
  const headers = new Headers(defaults);
  if (extra) {
    new Headers(extra).forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return headers;
}

/**
 * Streams plain UTF-8 text chunks (`text-delta` events) as `text/plain; charset=utf-8`.
 */
export function createAiTextStreamResponse(
  events: AiEventSource,
  options: AiStreamResponseOptions = {},
): Response {
  const stream = createManagedReadableStream(
    events,
    (event) => (event.type === 'text-delta' ? event.text : null),
    options,
  );

  return new Response(stream, {
    status: options.status ?? 200,
    headers: buildStreamingHeaders(
      {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-accel-buffering': 'no',
      },
      options.headers,
    ),
  });
}

/**
 * Streams normalized `AiStreamEvent` frames as standard Server-Sent Events (`text/event-stream`),
 * ending with `event: done\ndata: [DONE]\n\n`.
 */
export function createAiSseStreamResponse(
  events: AiEventSource,
  options: AiStreamResponseOptions = {},
): Response {
  const stream = createManagedReadableStream(
    events,
    (event) => formatSseEvent({ event: event.type, data: JSON.stringify(event) }),
    {
      ...options,
      heartbeatChunk: ': keep-alive\n\n',
      onDoneChunk: () => formatSseEvent({ event: 'done', data: '[DONE]' }),
      onErrorChunk: (err) =>
        formatSseEvent({
          event: 'error',
          data: JSON.stringify({
            type: 'error',
            message: err instanceof Error ? err.message : String(err),
          }),
        }),
    },
  );

  return new Response(stream, {
    status: options.status ?? 200,
    headers: buildStreamingHeaders(
      {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
      options.headers,
    ),
  });
}

/**
 * Streams events using the AI Data Stream v1 line protocol (`x-vercel-ai-data-stream: v1`):
 * - `0:` text delta
 * - `g:` reasoning delta
 * - `9:` tool call
 * - `a:` tool result
 * - `2:` custom JSON data array
 * - `3:` error message
 * - `d:` finish metadata + usage
 */
export function createAiDataStreamResponse(
  events: AiEventSource,
  options: AiStreamResponseOptions = {},
): Response {
  const stream = createManagedReadableStream(
    events,
    (event) => {
      switch (event.type) {
        case 'text-delta':
          return `0:${JSON.stringify(event.text)}\n`;
        case 'reasoning-delta':
          return `g:${JSON.stringify(event.text)}\n`;
        case 'tool-call':
          return `9:${JSON.stringify({
            toolCallId: event.toolCall.id,
            toolName: event.toolCall.name,
            args: event.toolCall.args,
          })}\n`;
        case 'tool-result':
          return `a:${JSON.stringify({
            toolCallId: event.toolResult.id,
            result: event.toolResult.result,
          })}\n`;
        case 'data':
          return `2:${JSON.stringify([event.value])}\n`;
        case 'error':
          return `3:${JSON.stringify(event.message)}\n`;
        case 'finish':
          return `d:${JSON.stringify({
            finishReason: event.finishReason,
            ...(event.usage ? { usage: event.usage } : {}),
          })}\n`;
        case 'start':
        case 'usage':
          return null;
      }
    },
    {
      ...options,
      onErrorChunk: (err) =>
        `3:${JSON.stringify(err instanceof Error ? err.message : String(err))}\n`,
    },
  );

  return new Response(stream, {
    status: options.status ?? 200,
    headers: buildStreamingHeaders(
      {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'x-vercel-ai-data-stream': 'v1',
        'x-accel-buffering': 'no',
      },
      options.headers,
    ),
  });
}

/**
 * Emits an OpenAI Chat Completions compatible SSE stream (`chat.completion.chunk` + `data: [DONE]`),
 * allowing any OpenAI SDK client to consume a ForgeJS AI endpoint directly.
 */
export function createOpenAiCompatibleSseResponse(
  events: AiEventSource,
  options: OpenAiCompatibleSseResponseOptions,
): Response {
  const id = options.id ?? `chatcmpl-${crypto.randomUUID().replace(/-/g, '')}`;
  const created = options.created ?? Math.floor(Date.now() / 1000);
  let sentRole = false;

  const makeChunk = (
    delta: Record<string, unknown>,
    finishReason: string | null = null,
    usage?: AiTokenUsage,
  ): string => {
    const payload: Record<string, unknown> = {
      id,
      object: 'chat.completion.chunk',
      created,
      model: options.model,
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    };
    if (usage) {
      payload['usage'] = {
        prompt_tokens: usage.promptTokens ?? 0,
        completion_tokens: usage.completionTokens ?? 0,
        total_tokens:
          usage.totalTokens ?? (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0),
      };
    }
    return `data: ${JSON.stringify(payload)}\n\n`;
  };

  const stream = createManagedReadableStream(
    events,
    (event) => {
      if (event.type === 'text-delta') {
        const delta: Record<string, unknown> = { content: event.text };
        if (!sentRole) {
          delta['role'] = 'assistant';
          sentRole = true;
        }
        return makeChunk(delta, null);
      }
      if (event.type === 'reasoning-delta') {
        const delta: Record<string, unknown> = { reasoning_content: event.text };
        if (!sentRole) {
          delta['role'] = 'assistant';
          sentRole = true;
        }
        return makeChunk(delta, null);
      }
      if (event.type === 'tool-call') {
        return makeChunk(
          {
            tool_calls: [
              {
                index: 0,
                id: event.toolCall.id,
                type: 'function',
                function: {
                  name: event.toolCall.name,
                  arguments: JSON.stringify(event.toolCall.args ?? {}),
                },
              },
            ],
          },
          null,
        );
      }
      if (event.type === 'finish') {
        const mapped =
          event.finishReason === 'tool-calls'
            ? 'tool_calls'
            : event.finishReason === 'content-filter'
              ? 'content_filter'
              : event.finishReason === 'length'
                ? 'length'
                : 'stop';
        return makeChunk({}, mapped, event.usage);
      }
      return null;
    },
    {
      ...options,
      heartbeatChunk: ': keep-alive\n\n',
      onDoneChunk: () => 'data: [DONE]\n\n',
    },
  );

  return new Response(stream, {
    status: options.status ?? 200,
    headers: buildStreamingHeaders(
      {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      },
      options.headers,
    ),
  });
}
