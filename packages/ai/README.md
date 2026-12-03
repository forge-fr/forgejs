# @forge-fr/ai

Zero-external-dependency, Edge-native AI streaming protocol & orchestration primitives for ForgeJS across Node.js, Bun, and Cloudflare Workers / WinterCG Edge runtimes.

## Features

- **Unified `AiStreamEvent` Protocol**: Strongly typed stream events for text deltas, reasoning deltas, tool calls, tool results, custom data annotations, token usage, errors, and finish metadata.
- **HTTP Streaming Responses**: `createAiTextStreamResponse()`, `createAiSseStreamResponse()`, `createAiDataStreamResponse()` (`x-vercel-ai-data-stream: v1`), and `createOpenAiCompatibleSseResponse()` (`chat.completion.chunk`) with abort cleanup and `onFinish` hooks.
- **Zero-Dep Provider SSE Parsers**: Incremental Web `ReadableStream` parsers for Google Gemini (`streamGenerateContent?alt=sse`), OpenAI / Groq / OpenRouter / vLLM, and Anthropic Messages SSE streams.
- **Structured Output & Multi-Step Tool Loops**: `collectStructuredJson()` with markdown-fence stripping & schema validation, plus `runAiToolLoop()` with max-step guards and parallel tool execution.
- **ForgeJS DI Plugin**: `createAiPlugin()` registers shared streaming defaults and observability hooks into `ForgeApplication`.
