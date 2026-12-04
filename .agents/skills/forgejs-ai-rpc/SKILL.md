---
name: forgejs-ai-rpc
description: Build AI streaming backends, typed RPC clients, Standard Webhooks verification, and failover transactional mail with ForgeJS v1.1.0.
---

# ForgeJS AI, Typed RPC, Webhooks & Mail Skill (v1.1.0)

## Package Selection
- **`@forge-fr/ai`**: Unified SSE streams, AI Data Stream v1, OpenAI-compatible SSE, and bounded tool-execution loops (always configure max steps and abort signals).
- **`@forge-fr/client`**: End-to-end typed HTTP RPC client sharing server route contracts with frontend apps or microservices.
- **`@forge-fr/webhooks`**: Standard Webhooks HMAC signature verification on **raw request bytes** plus timestamp tolerance & replay protection.
- **`@forge-fr/mail`**: Transactional email templates with automatic provider failover (e.g. Resend -> Postmark / SMTP) and idempotency support.

## Guardrails
- Always verify webhook signatures on the raw body string/buffer BEFORE calling `JSON.parse()`.
- Always bound AI tool loops (`maxSteps`) and validate every tool argument with a Zod schema.
- Keep provider API keys exclusively in server-side `process.env` or Worker `env` bindings.
