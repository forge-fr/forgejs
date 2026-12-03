# ForgeJS AI Streaming + End-to-End Type-Safe RPC Starter

Dual-deploy (Node.js/Docker AND Cloudflare Workers) starter combining `@forge-fr/ai` (SSE, AI Data Stream v1, OpenAI-compatible SSE, multi-step `runAiToolLoop`) with `@forge-fr/client` (`createTypedApp` + `createClient<AppType>`).

## Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```

## Deploy to Cloudflare Workers

```bash
npm run deploy:cf
```
