# Release & Versioning

> Semantic Versioning across all 25 @forge-fr/* packages, what shipped in v1.0.0 General Availability, and how public npm and GitHub Packages releases run.

- **Section**: Community & Contributing
- **Packages**: @forge-fr/core, @forge-fr/config, @forge-fr/http, @forge-fr/database, @forge-fr/client, @forge-fr/webhooks, @forge-fr/mail, @forge-fr/ai, @forge-fr/cli
- **Version**: v1.0.0
- **Updated**: 2026-12-02
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/community/release-and-versioning
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/community/release-and-versioning.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/CHANGELOG.md

## What shipped in v1.0.0 General Availability & Ecosystem Expansion

v1.0.0 completes all 7 production-readiness milestones across the workspace, expanded to 25 @forge-fr/* packages, 15 official plugins, and 6 deploy-ready starter templates in examples/.

- End-to-End Type-Safe RPC (@forge-fr/client): Zero-codegen shared contracts, typed proxy/fetch callers, typed error envelopes, retries, and timeouts across browser, Node.js, Bun, and Edge.
- Multi-Engine Edge DB, Cache & Storage: Added SQLite/LibSQL/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP adapters in @forge-fr/database, plus Cloudflare KV, Upstash Redis REST, and Cloudflare R2.
- Horizontal Realtime Scaling (@forge-fr/http): Added distributed RealtimeRoomHub, presence sync, Redis Pub/Sub backplane adapter, backpressure caps, and heartbeat sweeps.
- Production Ecosystem Plugins: Added zero-dependency Edge-safe @forge-fr/webhooks (HMAC-SHA256 verification & signed delivery), @forge-fr/mail (Resend, Postmark, SendGrid, templates), and @forge-fr/ai (OpenAI, Anthropic, Gemini SSE streaming & tool-calling).
- Deploy-Ready Starter Templates (examples/): Added 6 complete runnable starter backends (Node Docker API, Cloudflare Workers + D1 + Drizzle, Bun + PostgreSQL + Queue, Realtime Chat Cluster, Production SaaS Webhooks/Mail, AI Streaming RPC Fullstack).
- @forge-fr/core & @forge-fr/authorization DX: Added kernel.prepare(), kernel.resolve(), kernel.resolveOptional(), and kernel.has(), interface-friendly EventMap, first-class controllers & typed metadata in defineModule(), and numeric string | number IDs in ownership/tenant guards.
- @forge-fr/node & @forge-fr/http Bridges: Added toNodeHandler() and createNodeMiddleware() for Express, Connect, and Vite middlewares, plus readNodeMultipartStream() and parseNodeMultipart() with automatic magic-byte verification.
- Packaging Hygiene across all 25 packages: Explicit "./package.json": "./package.json" exports enforced by workspace and isolated tarball validators.
- @forge-fr/queue: Added createJobScheduler (5/6-field cron + IANA timezones + distributed Redis/Postgres lease locks), createTransactionalOutbox (atomic DB outbox + SKIP LOCKED relay), and createDurableEventBridge (EventDispatcher -> Queue with DLQ replay).

## Automated publishing in dependency order to npm and GitHub Packages

GitHub Actions workflows (.github/workflows/release.yml and github-packages.yml) validate, test, audit, and publish all 25 @forge-fr/* packages in strict topological dependency order (core → config → router → http → ... → cli) to the public npm registry (https://registry.npmjs.org) with npm OIDC provenance and to GitHub Packages.

| Release Detail | Current Value |
| --- | --- |
| Current Release | 1.0.0 General Availability (all 25 @forge-fr/* packages) |
| License | MIT |
| Public Repository | https://github.com/forge-fr/forgejs |
| Registries | https://registry.npmjs.org (primary) & https://npm.pkg.github.com (mirror) |
| Verification | 25/25 workspace builds verified on Node 22 & Bun 1.4 with 75/75 boundary checks |
