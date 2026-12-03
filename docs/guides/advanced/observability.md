# Logging, Metrics, Tracing & Health Checks

> Structured JSON logging with automatic secret masking, correlation IDs, OpenTelemetry tracing, and /health/live & /health/ready endpoints.

- **Section**: Advanced Features
- **Packages**: @forge-fr/logger
- **Version**: v1.0.0
- **Updated**: 2026-11-27
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/advanced/observability
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/advanced/observability.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/security-and-observability.md

## Safe structured logs, request IDs & health probes

@forge-fr/logger automatically hides SecretValue fields, passwords, tokens, and database URL credentials, cleans unsafe line breaks from log messages, passes x-correlation-id headers, and registers production-safe health endpoints.

**File: `src/observability.ts`**

```ts
import { secret } from '@forge-fr/core';
import { createHttpApp } from '@forge-fr/http';
import {
  createCorrelationIdMiddleware,
  createMemoryLogSink,
  createPinoLogger,
  registerHealthRoutes,
} from '@forge-fr/logger';

const sink = createMemoryLogSink();
const logger = createPinoLogger({ destination: sink.stream });

logger.info('db.connect', {
  databaseUrl: 'postgres://user:secretpass@db.local:5432/app',
  apiKey: secret('sk_live_very_secret_value'),
});

const app = createHttpApp();
app.use(createCorrelationIdMiddleware());
registerHealthRoutes(app, { registry: app.kernel.health });
```

## OpenTelemetry tracing & HTTP metrics

Add createObservabilityPlugin() or createOtelHttpMiddleware() with createOtelInstrumentation() to export OpenTelemetry spans, active-request gauges, and HTTP latency histograms without coupling your handlers to a specific monitoring vendor.

**File: `src/otel.ts`**

```ts
import { createHttpApp } from '@forge-fr/http';
import {
  createCorrelationIdMiddleware,
  createOtelHttpMiddleware,
  createOtelInstrumentation,
} from '@forge-fr/logger';

const instrumentation = createOtelInstrumentation({
  serviceName: 'forge-billing-api',
  serviceVersion: '1.0.0',
});

const app = createHttpApp();
app.use(createCorrelationIdMiddleware());
app.use(
  createOtelHttpMiddleware({
    instrumentation,
    ignorePaths: ['/health/live', '/health/ready'],
    exposeTraceIdHeader: true,
  }),
);
```

## Edge structured logging (@forge-fr/logger/edge)

For Cloudflare Workers, Deno Deploy, or Vercel Edge where Pino native streams are unnecessary, import createEdgeLogger() or createEdgeObservabilityPlugin() from @forge-fr/logger/edge. It applies the exact same SecretValue redaction, inline credential masking, and log-injection protection with zero Node.js dependencies.

**File: `src/edge-logger.ts`**

```ts
import { createEdgeLogger } from '@forge-fr/logger/edge';

const logger = createEdgeLogger({
  base: { service: 'forge-d1-worker', env: 'production' },
});

logger.info('note.created', {
  noteId: 'note_42',
  // Credentials in URLs or tokens are automatically redacted
  endpoint: 'https://user:secret@edge.internal/sync',
});
```

- [Example: Cloudflare Workers + Edge Logger](https://github.com/forge-fr/forgejs/tree/main/examples/cloudflare-workers-d1-drizzle) — Deployable Worker using createEdgeLogger() from @forge-fr/logger/edge alongside D1, KV, and R2.
- [API Reference: @forge-fr/logger](/api/logger) — Full export catalog for Pino, Edge logger, redaction helpers, OpenTelemetry, and health probes.
