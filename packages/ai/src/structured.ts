import {
  AiStreamError,
  type AiEventSource,
  type AiFinishReason,
  type AiStreamEvent,
  type AiStreamSummary,
  type AiTokenUsage,
  type AiToolCall,
  type AiToolResult,
} from './types.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function stripForbidden(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(stripForbidden);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    Object.defineProperty(out, key, {
      value: stripForbidden((value as Record<string, unknown>)[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

/**
 * Consumes any `AiEventSource` into a consolidated summary (text, reasoning,
 * tool calls/results, usage, finishReason).
 */
export async function collectAiStream(source: AiEventSource): Promise<AiStreamSummary> {
  let text = '';
  let reasoning = '';
  const toolCalls: AiToolCall[] = [];
  const toolResults: AiToolResult[] = [];
  const data: unknown[] = [];
  let usage: AiTokenUsage | undefined;
  let finishReason: AiFinishReason = 'stop';

  for await (const event of source) {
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
  }

  return {
    text,
    reasoning,
    toolCalls,
    toolResults,
    data,
    ...(usage !== undefined ? { usage } : {}),
    finishReason,
  };
}

/**
 * Extracts a JSON object/array from raw LLM text output, gracefully stripping
 * surrounding markdown code fences (```json ... ```) and prototype pollution keys.
 */
export function extractJsonFromText(rawText: string): unknown {
  let candidate = rawText.trim();
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(candidate);
  if (fenceMatch && fenceMatch[1]) {
    candidate = fenceMatch[1].trim();
  }

  if (!candidate.startsWith('{') && !candidate.startsWith('[')) {
    const firstObj = candidate.indexOf('{');
    const firstArr = candidate.indexOf('[');
    const start =
      firstObj === -1
        ? firstArr
        : firstArr === -1
          ? firstObj
          : Math.min(firstObj, firstArr);
    if (start !== -1) {
      const endChar = candidate[start] === '{' ? '}' : ']';
      const end = candidate.lastIndexOf(endChar);
      if (end > start) {
        candidate = candidate.slice(start, end + 1);
      }
    }
  }

  try {
    const parsed: unknown = JSON.parse(candidate, (key, val) =>
      FORBIDDEN_KEYS.has(key) ? undefined : val,
    );
    return stripForbidden(parsed);
  } catch (err) {
    throw new AiStreamError(
      'Failed to parse structured JSON from AI stream output',
      'AI_STRUCTURED_OUTPUT_ERROR',
      502,
      { preview: candidate.slice(0, 200) },
      err,
    );
  }
}

export interface StandardSchemaLike<T> {
  readonly '~standard': {
    readonly validate: (
      value: unknown,
    ) => Promise<{ readonly value: T } | { readonly issues: readonly unknown[] }> | { readonly value: T } | { readonly issues: readonly unknown[] };
  };
}

export type StructuredOutputValidator<T> =
  | StandardSchemaLike<T>
  | ((value: unknown) => Promise<T> | T);

export interface StructuredJsonResult<T> {
  readonly object: T;
  readonly summary: AiStreamSummary;
}

/**
 * Collects an AI token stream, extracts JSON safely, and validates it with either
 * a Standard Schema (Zod/Valibot/ArkType) or a custom validator function.
 */
export async function collectStructuredJson<T = unknown>(
  source: AiEventSource,
  validator?: StructuredOutputValidator<T>,
): Promise<StructuredJsonResult<T>> {
  const summary = await collectAiStream(source);
  const rawObject = extractJsonFromText(summary.text);

  if (!validator) {
    return { object: rawObject as T, summary };
  }

  if (typeof validator === 'function') {
    const validated = await validator(rawObject);
    return { object: validated, summary };
  }

  const res = await validator['~standard'].validate(rawObject);
  if ('issues' in res) {
    throw new AiStreamError(
      'Structured AI JSON output failed schema validation',
      'AI_STRUCTURED_OUTPUT_ERROR',
      422,
      { issues: res.issues },
    );
  }
  return { object: res.value, summary };
}

export interface AiToolDefinition<TArgs = unknown, TResult = unknown> {
  readonly description?: string;
  readonly validateArgs?: StructuredOutputValidator<TArgs>;
  readonly execute: (args: TArgs, context: { readonly toolCallId: string; readonly signal?: AbortSignal }) => Promise<TResult> | TResult;
}

export interface AiToolLoopStepContext {
  readonly step: number;
  readonly previousToolResults: readonly AiToolResult[];
  readonly signal?: AbortSignal;
}

export interface RunAiToolLoopOptions {
  /** Produces the stream of events for a single model turn. */
  readonly generate: (ctx: AiToolLoopStepContext) => AiEventSource | Promise<AiEventSource>;
  /** Map of tool names to executable server-side handlers. */
  readonly tools: Readonly<Record<string, AiToolDefinition>>;
  /** Maximum number of model->tool->model turns (default: 5). */
  readonly maxSteps?: number;
  readonly signal?: AbortSignal;
}

/**
 * Runs a bounded server-side multi-step AI tool-calling loop as a single unified
 * `AsyncGenerator<AiStreamEvent>` ready to stream straight into `createAiSseStreamResponse`
 * or `createAiDataStreamResponse`.
 */
export async function* runAiToolLoop(options: RunAiToolLoopOptions): AsyncGenerator<AiStreamEvent> {
  const maxSteps = Math.max(1, options.maxSteps ?? 5);
  let previousToolResults: AiToolResult[] = [];

  for (let step = 1; step <= maxSteps; step++) {
    if (options.signal?.aborted) {
      throw new AiStreamError('AI tool loop aborted', 'AI_STREAM_ABORTED', 499);
    }

    const turnSource = await options.generate({
      step,
      previousToolResults,
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });

    const stepToolCalls: AiToolCall[] = [];
    let lastFinish: AiStreamEvent | null = null;

    for await (const event of turnSource) {
      if (event.type === 'tool-call') {
        stepToolCalls.push(event.toolCall);
        yield event;
      } else if (event.type === 'finish') {
        lastFinish = event;
      } else {
        yield event;
      }
    }

    if (stepToolCalls.length === 0) {
      if (lastFinish) {
        yield lastFinish;
      } else {
        yield { type: 'finish', finishReason: 'stop' };
      }
      return;
    }

    if (step === maxSteps) {
      throw new AiStreamError(
        `AI tool loop exceeded maximum allowed steps (${maxSteps})`,
        'AI_MAX_STEPS_EXCEEDED',
        422,
        { maxSteps },
      );
    }

    const executedResults = await Promise.all(
      stepToolCalls.map(async (call): Promise<AiToolResult> => {
        const tool = options.tools[call.name];
        if (!tool) {
          return {
            id: call.id,
            name: call.name,
            result: { error: `Unknown tool "${call.name}"` },
            isError: true,
          };
        }

        try {
          let args = call.args;
          if (tool.validateArgs) {
            if (typeof tool.validateArgs === 'function') {
              args = await tool.validateArgs(call.args);
            } else {
              const validation = await tool.validateArgs['~standard'].validate(call.args);
              if ('issues' in validation) {
                return {
                  id: call.id,
                  name: call.name,
                  result: { error: 'Invalid tool arguments', issues: validation.issues },
                  isError: true,
                };
              }
              args = validation.value;
            }
          }
          const result = await tool.execute(args, {
            toolCallId: call.id,
            ...(options.signal !== undefined ? { signal: options.signal } : {}),
          });
          return { id: call.id, name: call.name, result };
        } catch (err) {
          return {
            id: call.id,
            name: call.name,
            result: { error: err instanceof Error ? err.message : String(err) },
            isError: true,
          };
        }
      }),
    );

    for (const toolResult of executedResults) {
      yield { type: 'tool-result', toolResult };
    }
    previousToolResults = executedResults;
  }
}
