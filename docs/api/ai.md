# @forge-fr/ai

> Edge-native AI streaming protocol primitives: Text, SSE, AI Data Stream v1, and OpenAI-compatible responses, zero-dep Gemini/OpenAI/Anthropic SSE parsers, structured JSON, and tool loops.

- **Version**: v1.1.0
- **Layer**: Infrastructure
- **Category**: infrastructure
- **Tarball**: 12.1 kB (24 files)
- **Internal deps**: @forge-fr/core, @forge-fr/http
- **Runtime deps**: zero runtime dependencies
- **Peer deps**: none
- **HTML URL**: https://github.com/forge-fr/forgejs/api/ai
- **Markdown URL**: https://github.com/forge-fr/forgejs/api/ai.md

## Installation

```bash
# Add once to .npmrc: @forge-fr:registry=https://npm.pkg.github.com
npm install @forge-fr/ai
```

## Plugin Metadata

- **Factory**: `createAiPlugin`
- **Tokens**: `AiTokens`
- **Health probe**: `N/A`
- **Capabilities**: `di:register`

## Runtime & Error Semantics

- **Runtime**: Zero third-party runtime dependencies and zero node:* or Bun globals. Built entirely on Web ReadableStream, TextEncoder/TextDecoder, and Response for Node.js, Bun, and Cloudflare Workers.
- **Errors**: Throws AiStreamError with structured codes (AI_STREAM_PARSE_ERROR, AI_STREAM_ABORTED, AI_STRUCTURED_OUTPUT_ERROR, AI_TOOL_EXECUTION_ERROR, AI_MAX_STEPS_EXCEEDED).

## Usage Example

```ts
import { createHttpApp } from '@forge-fr/http';
import { createAiSseStreamResponse, parseGeminiSseStream } from '@forge-fr/ai';

const app = createHttpApp();
app.post('/api/chat', async (ctx) => {
  const upstream = await fetch(geminiStreamUrl, { method: 'POST', body: await ctx.text() });
  return createAiSseStreamResponse(parseGeminiSseStream(upstream), { signal: ctx.signal });
});
```

## Public Exports

### HTTP Streaming Responses & Provider SSE Parsers

- **Values**: `createAiTextStreamResponse`, `createAiSseStreamResponse`, `createAiDataStreamResponse`, `createOpenAiCompatibleSseResponse`, `parseSseStream`, `parseOpenAiSseStream`, `parseGeminiSseStream`, `parseAnthropicSseStream`
- **Types**: `RawSseFrame`, `AiStreamResponseOptions`, `OpenAiCompatibleSseResponseOptions`, `AiStreamEvent`, `AiEventSource`, `AiTokenUsage`, `AiFinishReason`, `AiToolCall`, `AiToolResult`, `AiStreamSummary`, `AiStreamLifecycleHooks`

### Structured Output, Tool Loops & DI Plugin

- **Values**: `collectAiStream`, `extractJsonFromText`, `collectStructuredJson`, `runAiToolLoop`, `createAiPlugin`, `AiTokens`, `AiStreamError`
- **Types**: `AiStreamErrorCode`, `StandardSchemaLike`, `StructuredOutputValidator`, `StructuredJsonResult`, `AiToolDefinition`, `AiToolLoopStepContext`, `RunAiToolLoopOptions`, `AiStreamDefaults`, `AiPluginOptions`
