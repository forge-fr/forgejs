import {
  AiStreamError,
  type AiFinishReason,
  type AiStreamEvent,
  type AiTokenUsage,
} from './types.js';

const utf8Decoder = new TextDecoder();

export interface RawSseFrame {
  readonly event?: string;
  readonly id?: string;
  readonly data: string;
}

function getReadableStream(
  input: Response | ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
  if (input instanceof Response) {
    if (!input.body) {
      throw new AiStreamError('AI upstream Response has an empty body', 'AI_STREAM_PARSE_ERROR', 502);
    }
    return input.body;
  }
  return input;
}

/**
 * Spec-compliant incremental SSE parser over a Web `ReadableStream<Uint8Array>`.
 * Handles arbitrary UTF-8 chunk boundaries, `\r\n` / `\n` line endings, and multi-line `data:` blocks.
 */
export async function* parseSseStream(
  input: Response | ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<RawSseFrame> {
  const stream = getReadableStream(input);
  const reader = stream.getReader();
  let buffer = '';
  let currentEvent: string | undefined;
  let currentId: string | undefined;
  let dataLines: string[] = [];

  const flushFrame = (): RawSseFrame | null => {
    if (dataLines.length === 0 && currentEvent === undefined && currentId === undefined) {
      return null;
    }
    const frame: RawSseFrame = {
      ...(currentEvent !== undefined ? { event: currentEvent } : {}),
      ...(currentId !== undefined ? { id: currentId } : {}),
      data: dataLines.join('\n'),
    };
    currentEvent = undefined;
    currentId = undefined;
    dataLines = [];
    return frame;
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw new AiStreamError('AI stream reading aborted', 'AI_STREAM_ABORTED', 499);
      }

      const { done, value } = await reader.read();
      if (done) break;

      buffer += utf8Decoder.decode(value, { stream: true });

      let lineEnd = buffer.indexOf('\n');
      while (lineEnd !== -1) {
        let line = buffer.slice(0, lineEnd);
        buffer = buffer.slice(lineEnd + 1);
        if (line.endsWith('\r')) {
          line = line.slice(0, -1);
        }

        if (line === '') {
          const frame = flushFrame();
          if (frame) yield frame;
        } else if (line.startsWith(':')) {
          // Comment / heartbeat frame — ignore
        } else {
          const colon = line.indexOf(':');
          const field = colon === -1 ? line : line.slice(0, colon);
          let val = colon === -1 ? '' : line.slice(colon + 1);
          if (val.startsWith(' ')) val = val.slice(1);

          if (field === 'event') currentEvent = val;
          else if (field === 'id') currentId = val;
          else if (field === 'data') dataLines.push(val);
        }

        lineEnd = buffer.indexOf('\n');
      }
    }

    buffer += utf8Decoder.decode();
    if (buffer.length > 0) {
      const line = buffer.endsWith('\r') ? buffer.slice(0, -1) : buffer;
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }
    const trailing = flushFrame();
    if (trailing) yield trailing;
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore already-closed reader
    }
    reader.releaseLock();
  }
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function normalizeFinishReason(reason: unknown): AiFinishReason {
  if (typeof reason !== 'string') return 'unknown';
  const r = reason.toLowerCase();
  if (r === 'stop' || r === 'end_turn' || r === 'stop_sequence') return 'stop';
  if (r === 'length' || r === 'max_tokens') return 'length';
  if (r === 'tool_calls' || r === 'tool_use' || r === 'function_call') return 'tool-calls';
  if (r === 'content_filter' || r === 'safety' || r === 'recitation') return 'content-filter';
  return 'unknown';
}

/**
 * Parses OpenAI Chat Completions SSE streams (`chat.completion.chunk`, including
 * Groq, Together, OpenRouter, vLLM, and Ollama OpenAI-compatible endpoints)
 * into normalized `AiStreamEvent`s.
 */
export async function* parseOpenAiSseStream(
  input: Response | ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<AiStreamEvent> {
  const pendingTools = new Map<number, { id: string; name: string; argsText: string }>();
  let started = false;
  let lastUsage: AiTokenUsage | undefined;
  let finishReason: AiFinishReason = 'stop';

  for await (const frame of parseSseStream(input, signal)) {
    const trimmed = frame.data.trim();
    if (!trimmed) continue;
    if (trimmed === '[DONE]') {
      break;
    }

    const parsed = safeJson(trimmed) as Record<string, unknown> | null;
    if (!parsed) continue;

    if (!started) {
      started = true;
      yield {
        type: 'start',
        ...(typeof parsed['id'] === 'string' ? { id: parsed['id'] } : {}),
        ...(typeof parsed['model'] === 'string' ? { model: parsed['model'] } : {}),
      };
    }

    const usageRaw = parsed['usage'] as Record<string, unknown> | undefined;
    if (usageRaw && typeof usageRaw === 'object') {
      lastUsage = {
        ...(typeof usageRaw['prompt_tokens'] === 'number'
          ? { promptTokens: usageRaw['prompt_tokens'] }
          : {}),
        ...(typeof usageRaw['completion_tokens'] === 'number'
          ? { completionTokens: usageRaw['completion_tokens'] }
          : {}),
        ...(typeof usageRaw['total_tokens'] === 'number'
          ? { totalTokens: usageRaw['total_tokens'] }
          : {}),
      };
      yield { type: 'usage', usage: lastUsage };
    }

    const choices = parsed['choices'];
    if (!Array.isArray(choices) || choices.length === 0) continue;
    const choice = choices[0] as Record<string, unknown>;
    const delta = choice['delta'] as Record<string, unknown> | undefined;

    if (delta && typeof delta === 'object') {
      if (typeof delta['reasoning_content'] === 'string' && delta['reasoning_content'].length > 0) {
        yield { type: 'reasoning-delta', text: delta['reasoning_content'] };
      }
      if (typeof delta['content'] === 'string' && delta['content'].length > 0) {
        yield { type: 'text-delta', text: delta['content'] };
      }
      if (Array.isArray(delta['tool_calls'])) {
        for (const rawTc of delta['tool_calls']) {
          if (typeof rawTc !== 'object' || rawTc === null) continue;
          const tc = rawTc as Record<string, unknown>;
          const idx = typeof tc['index'] === 'number' ? tc['index'] : 0;
          const fn = tc['function'] as Record<string, unknown> | undefined;
          const existing = pendingTools.get(idx) ?? {
            id: typeof tc['id'] === 'string' ? tc['id'] : `call_${idx}`,
            name: '',
            argsText: '',
          };
          if (typeof tc['id'] === 'string' && tc['id'].length > 0) existing.id = tc['id'];
          if (fn && typeof fn['name'] === 'string') existing.name += fn['name'];
          if (fn && typeof fn['arguments'] === 'string') existing.argsText += fn['arguments'];
          pendingTools.set(idx, existing);
        }
      }
    }

    if (typeof choice['finish_reason'] === 'string' && choice['finish_reason'].length > 0) {
      finishReason = normalizeFinishReason(choice['finish_reason']);
    }
  }

  for (const [, tc] of Array.from(pendingTools.entries()).sort(([a], [b]) => a - b)) {
    const parsedArgs = tc.argsText.trim().length > 0 ? (safeJson(tc.argsText) ?? tc.argsText) : {};
    yield {
      type: 'tool-call',
      toolCall: { id: tc.id, name: tc.name, args: parsedArgs },
    };
  }

  yield {
    type: 'finish',
    finishReason,
    ...(lastUsage !== undefined ? { usage: lastUsage } : {}),
  };
}

/**
 * Parses Google Gemini REST `streamGenerateContent?alt=sse` responses into
 * normalized `AiStreamEvent`s (supports text, thought/reasoning parts, functionCalls, and usageMetadata).
 */
export async function* parseGeminiSseStream(
  input: Response | ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<AiStreamEvent> {
  let started = false;
  let lastUsage: AiTokenUsage | undefined;
  let finishReason: AiFinishReason = 'stop';
  let callIndex = 0;

  for await (const frame of parseSseStream(input, signal)) {
    const trimmed = frame.data.trim();
    if (!trimmed || trimmed === '[DONE]') continue;

    const parsed = safeJson(trimmed) as Record<string, unknown> | null;
    if (!parsed) continue;

    if (!started) {
      started = true;
      yield {
        type: 'start',
        ...(typeof parsed['responseId'] === 'string' ? { id: parsed['responseId'] } : {}),
        ...(typeof parsed['modelVersion'] === 'string' ? { model: parsed['modelVersion'] } : {}),
      };
    }

    const candidates = parsed['candidates'];
    if (Array.isArray(candidates) && candidates.length > 0) {
      const candidate = candidates[0] as Record<string, unknown>;
      const content = candidate['content'] as Record<string, unknown> | undefined;
      const parts = content?.['parts'];
      if (Array.isArray(parts)) {
        for (const rawPart of parts) {
          if (typeof rawPart !== 'object' || rawPart === null) continue;
          const part = rawPart as Record<string, unknown>;
          if (typeof part['text'] === 'string' && part['text'].length > 0) {
            if (part['thought'] === true) {
              yield { type: 'reasoning-delta', text: part['text'] };
            } else {
              yield { type: 'text-delta', text: part['text'] };
            }
          }
          const fnCall = part['functionCall'] as Record<string, unknown> | undefined;
          if (fnCall && typeof fnCall['name'] === 'string') {
            callIndex++;
            yield {
              type: 'tool-call',
              toolCall: {
                id: typeof fnCall['id'] === 'string' ? fnCall['id'] : `gemini_call_${callIndex}`,
                name: fnCall['name'],
                args: fnCall['args'] ?? {},
              },
            };
          }
        }
      }
      if (typeof candidate['finishReason'] === 'string') {
        finishReason = normalizeFinishReason(candidate['finishReason']);
      }
    }

    const usageMeta = parsed['usageMetadata'] as Record<string, unknown> | undefined;
    if (usageMeta && typeof usageMeta === 'object') {
      lastUsage = {
        ...(typeof usageMeta['promptTokenCount'] === 'number'
          ? { promptTokens: usageMeta['promptTokenCount'] }
          : {}),
        ...(typeof usageMeta['candidatesTokenCount'] === 'number'
          ? { completionTokens: usageMeta['candidatesTokenCount'] }
          : {}),
        ...(typeof usageMeta['totalTokenCount'] === 'number'
          ? { totalTokens: usageMeta['totalTokenCount'] }
          : {}),
      };
      yield { type: 'usage', usage: lastUsage };
    }
  }

  yield {
    type: 'finish',
    finishReason,
    ...(lastUsage !== undefined ? { usage: lastUsage } : {}),
  };
}

/**
 * Parses Anthropic Messages API SSE streams (`message_start`, `content_block_start`,
 * `content_block_delta`, `content_block_stop`, `message_delta`) into normalized `AiStreamEvent`s.
 */
export async function* parseAnthropicSseStream(
  input: Response | ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<AiStreamEvent> {
  const activeTools = new Map<number, { id: string; name: string; argsText: string }>();
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let finishReason: AiFinishReason = 'stop';

  for await (const frame of parseSseStream(input, signal)) {
    const trimmed = frame.data.trim();
    if (!trimmed) continue;
    const parsed = safeJson(trimmed) as Record<string, unknown> | null;
    if (!parsed) continue;

    const eventType = typeof parsed['type'] === 'string' ? parsed['type'] : frame.event;

    if (eventType === 'message_start') {
      const msg = parsed['message'] as Record<string, unknown> | undefined;
      const usage = msg?.['usage'] as Record<string, unknown> | undefined;
      if (typeof usage?.['input_tokens'] === 'number') {
        promptTokens = usage['input_tokens'];
      }
      yield {
        type: 'start',
        ...(typeof msg?.['id'] === 'string' ? { id: msg['id'] } : {}),
        ...(typeof msg?.['model'] === 'string' ? { model: msg['model'] } : {}),
      };
    } else if (eventType === 'content_block_start') {
      const idx = typeof parsed['index'] === 'number' ? parsed['index'] : 0;
      const block = parsed['content_block'] as Record<string, unknown> | undefined;
      if (block?.['type'] === 'tool_use' && typeof block['name'] === 'string') {
        activeTools.set(idx, {
          id: typeof block['id'] === 'string' ? block['id'] : `toolu_${idx}`,
          name: block['name'],
          argsText: '',
        });
      }
    } else if (eventType === 'content_block_delta') {
      const idx = typeof parsed['index'] === 'number' ? parsed['index'] : 0;
      const delta = parsed['delta'] as Record<string, unknown> | undefined;
      if (delta?.['type'] === 'text_delta' && typeof delta['text'] === 'string') {
        yield { type: 'text-delta', text: delta['text'] };
      } else if (delta?.['type'] === 'thinking_delta' && typeof delta['thinking'] === 'string') {
        yield { type: 'reasoning-delta', text: delta['thinking'] };
      } else if (delta?.['type'] === 'input_json_delta' && typeof delta['partial_json'] === 'string') {
        const tool = activeTools.get(idx);
        if (tool) tool.argsText += delta['partial_json'];
      }
    } else if (eventType === 'content_block_stop') {
      const idx = typeof parsed['index'] === 'number' ? parsed['index'] : 0;
      const tool = activeTools.get(idx);
      if (tool) {
        activeTools.delete(idx);
        const args = tool.argsText.trim().length > 0 ? (safeJson(tool.argsText) ?? tool.argsText) : {};
        yield {
          type: 'tool-call',
          toolCall: { id: tool.id, name: tool.name, args },
        };
      }
    } else if (eventType === 'message_delta') {
      const delta = parsed['delta'] as Record<string, unknown> | undefined;
      if (typeof delta?.['stop_reason'] === 'string') {
        finishReason = normalizeFinishReason(delta['stop_reason']);
      }
      const usage = parsed['usage'] as Record<string, unknown> | undefined;
      if (typeof usage?.['output_tokens'] === 'number') {
        completionTokens = usage['output_tokens'];
      }
    } else if (eventType === 'error') {
      const errObj = parsed['error'] as Record<string, unknown> | undefined;
      yield {
        type: 'error',
        message: typeof errObj?.['message'] === 'string' ? errObj['message'] : 'Anthropic stream error',
        ...(typeof errObj?.['type'] === 'string' ? { code: errObj['type'] } : {}),
      };
    }
  }

  const finalUsage: AiTokenUsage | undefined =
    promptTokens !== undefined || completionTokens !== undefined
      ? {
          ...(promptTokens !== undefined ? { promptTokens } : {}),
          ...(completionTokens !== undefined ? { completionTokens } : {}),
          ...(promptTokens !== undefined && completionTokens !== undefined
            ? { totalTokens: promptTokens + completionTokens }
            : {}),
        }
      : undefined;

  if (finalUsage) {
    yield { type: 'usage', usage: finalUsage };
  }

  yield {
    type: 'finish',
    finishReason,
    ...(finalUsage !== undefined ? { usage: finalUsage } : {}),
  };
}
