import { createKernel } from '@forge-fr/core';
import { createHttpApp } from '@forge-fr/http';
import { describe, expect, it } from 'vitest';
import {
  AiTokens,
  collectAiStream,
  collectStructuredJson,
  createAiDataStreamResponse,
  createAiPlugin,
  createAiSseStreamResponse,
  createAiTextStreamResponse,
  createOpenAiCompatibleSseResponse,
  parseAnthropicSseStream,
  parseGeminiSseStream,
  parseOpenAiSseStream,
  runAiToolLoop,
  type AiStreamEvent,
  type AiStreamSummary,
} from '../src/index.js';

function streamFromChunks(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('@forge-fr/ai — Edge-Native AI Streaming, Parsers, Structured Output & Tool Loops', () => {
  it('parses OpenAI, Gemini, and Anthropic SSE streams across split byte boundaries', async () => {
    // 1. OpenAI SSE with reasoning + text + incremental tool call JSON + usage
    const openAiSse = streamFromChunks([
      'data: {"id":"cmpl_1","model":"gpt-4o","choices":[{"index":0,"delta":{"reasoning_content":"Thinking..."}}]}\n\n',
      'data: {"id":"cmpl_1","model":"gpt-4o","choices":[{"index":0,"delta":{"content":"Hello "}}]}\n\n',
      'data: {"id":"cmpl_1","model":"gpt-4o","choices":[{"index":0,"delta":{"content":"ForgeJS","tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_weather","arguments":"{\\"city\\":"}}]}}]}\n\n',
      'data: {"id":"cmpl_1","model":"gpt-4o","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"Jakarta\\"}"}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n',
      'data: [DONE]\n\n',
    ]);
    const openAiSummary = await collectAiStream(parseOpenAiSseStream(openAiSse));
    expect(openAiSummary.reasoning).toBe('Thinking...');
    expect(openAiSummary.text).toBe('Hello ForgeJS');
    expect(openAiSummary.toolCalls).toEqual([
      { id: 'call_1', name: 'get_weather', args: { city: 'Jakarta' } },
    ]);
    expect(openAiSummary.usage).toEqual({ promptTokens: 10, completionTokens: 5, totalTokens: 15 });
    expect(openAiSummary.finishReason).toBe('tool-calls');

    // 2. Gemini SSE with thought part, text parts, functionCall, and usageMetadata
    const geminiSse = streamFromChunks([
      'data: {"responseId":"resp_g1","modelVersion":"gemini-2.5-flash","candidates":[{"content":{"parts":[{"text":"Step 1","thought":true},{"text":"Halo "}]}}]}\n\n',
      'data: {"candidates":[{"content":{"parts":[{"text":"Dunia!"},{"functionCall":{"name":"lookup","args":{"id":42}}}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":8,"candidatesTokenCount":4,"totalTokenCount":12}}\n\n',
    ]);
    const geminiSummary = await collectAiStream(parseGeminiSseStream(geminiSse));
    expect(geminiSummary.reasoning).toBe('Step 1');
    expect(geminiSummary.text).toBe('Halo Dunia!');
    expect(geminiSummary.toolCalls).toEqual([
      { id: 'gemini_call_1', name: 'lookup', args: { id: 42 } },
    ]);
    expect(geminiSummary.usage?.totalTokens).toBe(12);

    // 3. Anthropic Messages SSE
    const anthropicSse = streamFromChunks([
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_a1","model":"claude-sonnet","usage":{"input_tokens":12}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi there"}}\n\n',
      'event: content_block_start\ndata: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"sum"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":2,\\"b\\":3}"}}\n\n',
      'event: content_block_stop\ndata: {"type":"content_block_stop","index":1}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}\n\n',
    ]);
    const anthropicSummary = await collectAiStream(parseAnthropicSseStream(anthropicSse));
    expect(anthropicSummary.text).toBe('Hi there');
    expect(anthropicSummary.toolCalls).toEqual([{ id: 'toolu_1', name: 'sum', args: { a: 2, b: 3 } }]);
    expect(anthropicSummary.usage).toEqual({
      promptTokens: 12,
      completionTokens: 7,
      totalTokens: 19,
    });
  });

  it('streams Text, SSE, AI Data Stream v1, and OpenAI-compatible SSE responses inside ForgeJS routes', async () => {
    const sampleEvents = (): AiStreamEvent[] => [
      { type: 'start', id: 'run_1', model: 'forge-llm' },
      { type: 'text-delta', text: 'Forge' },
      { type: 'text-delta', text: 'JS' },
      { type: 'data', value: { source: 'docs' } },
      { type: 'finish', finishReason: 'stop', usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 } },
    ];

    let capturedSummary: AiStreamSummary | undefined;
    const app = createHttpApp();
    app.get('/ai/text', () =>
      createAiTextStreamResponse(sampleEvents(), {
        onFinish: (s) => {
          capturedSummary = s;
        },
      }),
    );
    app.get('/ai/sse', () => createAiSseStreamResponse(sampleEvents()));
    app.get('/ai/data', () => createAiDataStreamResponse(sampleEvents()));
    app.get('/ai/openai', () =>
      createOpenAiCompatibleSseResponse(sampleEvents(), { model: 'forge-llm' }),
    );

    const textRes = await app.fetch(new Request('http://localhost/ai/text'));
    expect(await textRes.text()).toBe('ForgeJS');
    expect(capturedSummary?.text).toBe('ForgeJS');

    const sseRes = await app.fetch(new Request('http://localhost/ai/sse'));
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    const sseBody = await sseRes.text();
    expect(sseBody).toContain('event: text-delta');
    expect(sseBody).toContain('data: [DONE]');

    const dataRes = await app.fetch(new Request('http://localhost/ai/data'));
    expect(dataRes.headers.get('x-vercel-ai-data-stream')).toBe('v1');
    const dataBody = await dataRes.text();
    expect(dataBody).toContain('0:"Forge"\n');
    expect(dataBody).toContain('2:[{"source":"docs"}]\n');
    expect(dataBody).toContain('d:{"finishReason":"stop"');

    // Round-trip our OpenAI-compatible SSE response straight back through parseOpenAiSseStream!
    const openAiRes = await app.fetch(new Request('http://localhost/ai/openai'));
    const roundTrip = await collectAiStream(parseOpenAiSseStream(openAiRes));
    expect(roundTrip.text).toBe('ForgeJS');
    expect(roundTrip.usage?.totalTokens).toBe(7);
  });

  it('extracts and validates structured JSON and runs multi-step server-side tool loops', async () => {
    const fencedJsonEvents: AiStreamEvent[] = [
      { type: 'text-delta', text: 'Here is the plan:\n```json\n' },
      { type: 'text-delta', text: '{"title":"Launch","priority":1,"__proto__":{"bad":true}}' },
      { type: 'text-delta', text: '\n```' },
      { type: 'finish', finishReason: 'stop' },
    ];

    const structured = await collectStructuredJson<{ title: string; priority: number }>(
      fencedJsonEvents,
      (raw) => {
        const obj = raw as Record<string, unknown>;
        if (typeof obj['title'] !== 'string' || typeof obj['priority'] !== 'number') {
          throw new Error('Invalid shape');
        }
        return { title: obj['title'], priority: obj['priority'] };
      },
    );
    expect(structured.object).toEqual({ title: 'Launch', priority: 1 });

    // Multi-step tool loop: Turn 1 invokes `multiply`, Turn 2 uses result to produce final answer
    const loopEvents = runAiToolLoop({
      maxSteps: 3,
      tools: {
        multiply: {
          execute: (args) => {
            const { a, b } = args as { a: number; b: number };
            return { product: a * b };
          },
        },
      },
      generate: async ({ step, previousToolResults }) => {
        if (step === 1) {
          return [
            { type: 'tool-call', toolCall: { id: 'tc_1', name: 'multiply', args: { a: 6, b: 7 } } },
            { type: 'finish', finishReason: 'tool-calls' },
          ];
        }
        const product = (previousToolResults[0]?.result as { product: number }).product;
        return [
          { type: 'text-delta', text: `The answer is ${product}.` },
          { type: 'finish', finishReason: 'stop' },
        ];
      },
    });

    const summary = await collectAiStream(loopEvents);
    expect(summary.toolCalls).toHaveLength(1);
    expect(summary.toolResults).toEqual([{ id: 'tc_1', name: 'multiply', result: { product: 42 } }]);
    expect(summary.text).toBe('The answer is 42.');
  });

  it('registers AiTokens via createAiPlugin inside Forge Kernel', async () => {
    const kernel = createKernel({
      plugins: [
        createAiPlugin({ defaultHeartbeatMs: 10_000, defaultMaxToolSteps: 8 }),
      ],
    });
    await kernel.start();

    const defaults = kernel.container.resolve(AiTokens.streamDefaults);
    expect(defaults.defaultHeartbeatMs).toBe(10_000);
    expect(defaults.defaultMaxToolSteps).toBe(8);

    await kernel.dispose();
  });
});
