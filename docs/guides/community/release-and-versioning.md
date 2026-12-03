# Release & Versioning

> Semantic Versioning with Changesets across all 25 @forge-fr/* packages, what shipped in v1.1.0, and how public npm, GitHub Packages, and GitHub Releases run automatically.

- **Section**: Community & Contributing
- **Packages**: @forge-fr/core, @forge-fr/config, @forge-fr/http, @forge-fr/database, @forge-fr/client, @forge-fr/webhooks, @forge-fr/mail, @forge-fr/ai, @forge-fr/cli
- **Version**: v1.1.0
- **Updated**: 2026-12-03
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/community/release-and-versioning
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/community/release-and-versioning.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/CHANGELOG.md

## What shipped in v1.1.0 Production Ecosystem Release

v1.1.0 synchronizes all 25 @forge-fr/* packages, 15 official plugins, 6 deploy-ready starter templates in examples/, open-source governance + automated PR review, and Changesets dual-registry publishing.

- End-to-End Type-Safe RPC (@forge-fr/client): Zero-codegen shared contracts, typed proxy/fetch callers, typed error envelopes, retries, and timeouts across browser, Node.js, Bun, and Edge.
- Multi-Engine Edge DB, Cache & Storage: Added SQLite/LibSQL/Turso, Cloudflare D1, MySQL/PlanetScale, and Neon HTTP adapters in @forge-fr/database, plus Cloudflare KV, Upstash Redis REST, and Cloudflare R2.
- Horizontal Realtime Scaling (@forge-fr/http): Added distributed RealtimeRoomHub, presence sync, Redis Pub/Sub backplane adapter, backpressure caps, and heartbeat sweeps.
- Production Ecosystem Plugins: Added zero-dependency Edge-safe @forge-fr/webhooks (HMAC-SHA256 verification & signed delivery), @forge-fr/mail (Resend, Postmark, SendGrid, templates), and @forge-fr/ai (OpenAI, Anthropic, Gemini SSE streaming & tool-calling).
- Deploy-Ready Starter Templates (examples/): Added 6 complete runnable starter backends (Node Docker API, Cloudflare Workers + D1 + Drizzle, Bun + PostgreSQL + Queue, Realtime Chat Cluster, Production SaaS Webhooks/Mail, AI Streaming RPC Fullstack).
- @forge-fr/core & @forge-fr/authorization DX: Added kernel.prepare(), kernel.resolve(), kernel.resolveOptional(), and kernel.has(), interface-friendly EventMap, first-class controllers & typed metadata in defineModule(), and numeric string | number IDs in ownership/tenant guards.
- @forge-fr/node & @forge-fr/http Bridges: Added toNodeHandler() and createNodeMiddleware() for Express, Connect, and Vite middlewares, plus readNodeMultipartStream() and parseNodeMultipart() with automatic magic-byte verification.
- Open-Source Governance, Automated PR Review & Changesets Releases: Added npm run pr:review (OWASP ASVS + architecture boundary checks), lockstep Changesets (.changeset/config.json), dual publishing to npm + GitHub Packages, and automated GitHub Releases with extracted CHANGELOG.md notes.
- @forge-fr/queue: Added createJobScheduler (5/6-field cron + IANA timezones + distributed Redis/Postgres lease locks), createTransactionalOutbox (atomic DB outbox + SKIP LOCKED relay), and createDurableEventBridge (EventDispatcher -> Queue with DLQ replay).

## Changesets & automated publishing to npm, GitHub Packages, and GitHub Releases

ForgeJS uses lockstep Changesets (.changeset/config.json) with .github/workflows/release.yml to version all 25 @forge-fr/* packages together, publish in strict topological dependency order (core → config → router → http → ... → cli) to both public npm (with OIDC provenance) and GitHub Packages, and create a GitHub Release displaying the version, CHANGELOG.md notes, and verified .tgz + SHA256SUMS.txt assets.

| Release Detail | Current Value |
| --- | --- |
| Current Release | 1.1.0 General Availability (all 25 @forge-fr/* packages) |
| Versioning Engine | Changesets (lockstep fixed group across 25 packages) |
| License | MIT |
| Public Repository | https://github.com/forge-fr/forgejs |
| Registries | https://registry.npmjs.org (primary) & https://npm.pkg.github.com (mirror) |
| Verification | 25/25 workspace builds verified on Node 22 & Bun 1.4 with 75/75 boundary checks |
