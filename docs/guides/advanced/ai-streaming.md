# AI & LLM Streaming

> Stream normalized OpenAI, Anthropic, and Gemini SSE responses, run multi-step tool loops, and validate structured JSON via @forge-fr/ai.

- **Section**: Advanced Features
- **Packages**: @forge-fr/ai, @forge-fr/http, @forge-fr/client
- **Version**: v1.0.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/advanced/ai-streaming
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/advanced/ai-streaming.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/packages/ai/src/index.ts

## Normalize OpenAI, Anthropic & Gemini SSE streams

@forge-fr/ai provides zero-dependency Web Streams parsers (parseOpenAiSseStream, parseAnthropicSseStream, parseGeminiSseStream) that turn vendor-specific SSE chunks into a single normalized AsyncGenerator<AiStreamEvent>, plus response writers for Forge SSE, AI Data Stream v1, plain text, and OpenAI-compatible /v1/chat/completions proxies.

**Stream Route (Gemini / OpenAI / Anthropic) (`src/routes/ai.ts`)**

```ts
import {
  createAiDataStreamResponse,
  createAiSseStreamResponse,
  createOpenAiCompatibleSseResponse,
  parseGeminiSseStream,
} from '@forge-fr/ai';
import { createHttpApp } from '@forge-fr/http';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

const app = createHttpApp();

app.post(
  '/api/ai/stream',
  validatedHandler({ body: z.object({ prompt: z.string().min(1) }) }, async (ctx, { body }) => {
    const upstream = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY ?? '',
        },
        body: JSON.stringify({ contents: [{ parts: [{ text: body.prompt }] }] }),
        signal: ctx.request.signal,
      },
    );

    // Swap with parseOpenAiSseStream(upstream) or parseAnthropicSseStream(upstream)
    const events = parseGeminiSseStream(upstream);

    // Emit SSE, AI Data Stream v1, or OpenAI-compatible SSE:
    return createAiSseStreamResponse(events, {
      signal: ctx.request.signal,
      heartbeatMs: 15_000,
    });
  }),
);
```

**Tool Loop & Structured JSON (`src/ai/tools.ts`)**

```ts
import {
  collectStructuredJson,
  createAiDataStreamResponse,
  runAiToolLoop,
  type AiStreamEvent,
} from '@forge-fr/ai';
import { z } from 'zod';

// 1. Bounded multi-step server-side tool loop
export function createAssistantStream(prompt: string, signal?: AbortSignal) {
  const loop = runAiToolLoop({
    maxSteps: 4,
    signal,
    tools: {
      lookup_order: {
        validateArgs: z.object({ orderId: z.string() }),
        execute: async ({ orderId }) => ({ orderId, status: 'shipped' }),
      },
    },
    generate: ({ step, previousToolResults }): AsyncIterable<AiStreamEvent> | Iterable<AiStreamEvent> => {
      if (step === 1) {
        return [
          { type: 'tool-call', toolCall: { id: 'tc_1', name: 'lookup_order', args: { orderId: 'ord_42' } } },
          { type: 'finish', finishReason: 'tool-calls' },
        ];
      }
      return [
        { type: 'text-delta', text: `Order status: ${JSON.stringify(previousToolResults[0]?.result)}` },
        { type: 'finish', finishReason: 'stop' },
      ];
    },
  });

  return createAiDataStreamResponse(loop, { signal });
}

// 2. Extract and validate structured JSON with Standard Schema v1 (Zod/Valibot/ArkType)
export async function parseSummary(events: AsyncIterable<AiStreamEvent>) {
  const schema = z.object({ sentiment: z.enum(['positive', 'neutral', 'negative']), score: z.number() });
  const { object, summary } = await collectStructuredJson(events, schema);
  return { object, usage: summary.usage };
}
```

- [Example: AI Streaming + Type-Safe RPC Fullstack](https://github.com/forge-fr/forgejs/tree/main/examples/ai-streaming-rpc-fullstack) — Runnable fullstack starter with SSE, AI Data Stream v1, OpenAI-compatible proxy, tool loops, and typed RPC client.
- [API Reference: @forge-fr/ai](/api/ai) — All exports for createAiPlugin, SSE parsers, stream response writers, and tool loops.

## Register lifecycle defaults with createAiPlugin()

Register createAiPlugin() on your ApplicationKernel to share default heartbeat intervals, max tool-call steps, and telemetry hooks (onStart, onFinish, onError) via AiTokens.streamDefaults across all AI routes.
