import {
  createAiDataStreamResponse,
  createAiSseStreamResponse,
  createOpenAiCompatibleSseResponse,
  runAiToolLoop,
  type AiStreamEvent,
} from '@forge-fr/ai';
import { createClient, createTypedApp } from '@forge-fr/client';
import { createHttpApp } from '@forge-fr/http';
import { createSecurityHeadersMiddleware } from '@forge-fr/security';
import { validatedHandler } from '@forge-fr/validation';
import { z } from 'zod';

export interface AiRpcAppOptions {
  /** Optional custom event generator (plug in `parseGeminiSseStream` / `parseOpenAiSseStream` in production). */
  readonly generateStream?: (prompt: string) => AsyncIterable<AiStreamEvent> | Iterable<AiStreamEvent>;
}

function createDefaultToolLoopStream(prompt: string): AsyncGenerator<AiStreamEvent> {
  return runAiToolLoop({
    maxSteps: 3,
    tools: {
      estimate_tokens: {
        execute: (args) => {
          const text = String((args as { text?: string }).text ?? '');
          return { wordCount: text.trim().split(/\s+/).filter(Boolean).length };
        },
      },
    },
    generate: ({ step, previousToolResults }) => {
      if (step === 1) {
        return [
          { type: 'start', id: `run_${crypto.randomUUID().slice(0, 8)}`, model: 'forge-starter-llm' },
          {
            type: 'tool-call',
            toolCall: { id: 'tc_1', name: 'estimate_tokens', args: { text: prompt } },
          },
          { type: 'finish', finishReason: 'tool-calls' },
        ];
      }
      const words = (previousToolResults[0]?.result as { wordCount: number } | undefined)?.wordCount ?? 0;
      return [
        { type: 'text-delta', text: `Processed prompt (${words} words): ` },
        { type: 'text-delta', text: prompt },
        {
          type: 'finish',
          finishReason: 'stop',
          usage: { promptTokens: words, completionTokens: words + 4, totalTokens: words * 2 + 4 },
        },
      ];
    },
  });
}

export function createAiRpcApp(options: AiRpcAppOptions = {}) {
  const httpApp = createHttpApp();
  httpApp.use(createSecurityHeadersMiddleware());
  const streamFactory = options.generateStream ?? createDefaultToolLoopStream;

  const typedApp = createTypedApp(httpApp)
    .get('/healthz', (ctx) => ctx.json({ status: 'ok', service: 'ai-streaming-rpc' }))
    .post(
      '/api/prompts/analyze',
      validatedHandler(
        {
          body: z.object({ prompt: z.string().min(1).max(4000) }),
          response: z.object({
            wordCount: z.number(),
            estimatedTokens: z.number(),
            ready: z.boolean(),
          }),
        },
        (ctx, { body }) => {
          const wordCount = body.prompt.trim().split(/\s+/).filter(Boolean).length;
          return ctx.json({
            wordCount,
            estimatedTokens: Math.ceil(wordCount * 1.3),
            ready: true,
          });
        },
      ),
    );

  // Streaming AI routes (SSE, AI Data Stream v1, and OpenAI-compatible SSE)
  httpApp.post(
    '/api/ai/sse',
    validatedHandler({ body: z.object({ prompt: z.string().min(1) }) }, (ctx, { body }) =>
      createAiSseStreamResponse(streamFactory(body.prompt), { signal: ctx.request.signal }),
    ),
  );

  httpApp.post(
    '/api/ai/data-stream',
    validatedHandler({ body: z.object({ prompt: z.string().min(1) }) }, (ctx, { body }) =>
      createAiDataStreamResponse(streamFactory(body.prompt), { signal: ctx.request.signal }),
    ),
  );

  httpApp.post(
    '/api/ai/v1/chat/completions',
    validatedHandler(
      {
        body: z.object({
          model: z.string().default('forge-starter-llm'),
          messages: z.array(z.object({ role: z.string(), content: z.string() })).min(1),
        }),
      },
      (ctx, { body }) => {
        const lastMsg = body.messages[body.messages.length - 1]?.content ?? '';
        return createOpenAiCompatibleSseResponse(streamFactory(lastMsg), {
          model: body.model,
          signal: ctx.request.signal,
        });
      },
    ),
  );

  return typedApp;
}

export type AiRpcAppType = ReturnType<typeof createAiRpcApp>;

/**
 * Creates a fully type-safe RPC client bound to `AiRpcAppType`.
 */
export function createAiRpcClient(baseUrl: string, customFetch?: typeof globalThis.fetch) {
  return createClient<AiRpcAppType>(baseUrl, {
    ...(customFetch ? { fetch: customFetch } : {}),
  });
}
