# Performance & Benchmarks

> How ForgeJS stays fast and the exact reproducible Node.js v22.23.5 and Bun 1.4.4 benchmark numbers from benchmarks/RESULTS.md.

- **Section**: Testing & Production
- **Packages**: @forge-fr/router, @forge-fr/http, @forge-fr/node, @forge-fr/bun
- **Version**: v1.1.0
- **Updated**: 2026-11-27
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/deployment/performance
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/deployment/performance.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/benchmarks/RESULTS.md

## Why ForgeJS handles requests quickly

- Exact static routes match in constant O(1) time before path normalization, and dynamic routes reuse memory buffers.
- Request context stays compact (creating URLs, query objects, and request IDs only when your handler actually reads them).
- Each runtime adapter uses fast native paths on Node.js and Bun while staying compatible with standard Web APIs.
- Zod v4 synchronous schemas compile to a direct safeParse() fast path at route setup.

## Measured results (Node.js v22.23.5 & Bun 1.4.4)

Measured on Linux 4.19.0-gvisor (x64, 2 vCPU, 4096 MB RAM) comparing ForgeJS against Elysia ^1.4.32, Hono ^4.13.22, Fastify ^5.12.8, NestJS Fastify ^12.6.3, and Express ^4.21.2 across the same 24-route setup (concurrency = 24, warmup = 600ms, duration = 1200ms).

| Benchmark Scenario | ForgeJS | Elysia | Hono | Fastify | NestJS | Express |
| --- | --- | --- | --- | --- | --- | --- |
| Node 22 — In-Process Static JSON (ops/s) | 306,148 | 140,463 | 130,076 | 25,455 | 18,413 | 6,852 |
| Node 22 — In-Process 5-Middleware (ops/s) | 247,782 | 119,704 | 97,269 | 24,425 | 14,187 | 8,042 |
| Node 22 — In-Process Zod POST (ops/s) | 49,161 | 43,313 | 42,701 | 13,569 | 10,675 | 4,212 |
| Node 22 — Live HTTP Static JSON (req/s) | 3,837.23 | 4,026.93 | 3,925.11 | 3,870.83 | 3,412.18 | 2,166.74 |
| Node 22 — Live HTTP 5-Middleware (req/s) | 4,625.94 | 4,488.38 | 4,244.77 | 4,577.14 | 3,552.14 | 2,246.65 |
| Node 22 — Live HTTP Zod POST (req/s) | 3,614.32 | 2,238.24 | 3,587.74 | 3,671.84 | 3,216.83 | 1,963.57 |
| Bun 1.4 — In-Process Static JSON (ops/s) | 759,025 | 900,146 | 475,506 | 34,544 | 27,131 | 23,635 |
| Bun 1.4 — Live HTTP Param+Query (req/s) | 6,534.87 | 6,254.69 | 6,222.75 | 4,689.70 | 4,132.81 | 3,600.79 |
| Bun 1.4 — Live HTTP 5-Middleware (req/s) | 6,228.92 | 7,098.36 | 5,992.08 | 4,538.23 | 3,954.61 | 2,610.99 |
| Bun 1.4 — Live HTTP Static JSON (req/s) | 5,947.27 | 6,987.42 | 6,291.22 | 5,022.95 | 4,501.26 | 4,277.16 |
| Cold Start Median — Node 22 / Bun 1.4 (ms) | 191.45 / 72.70 | 374.43 / 132.49 | 180.85 / 60.79 | 378.14 / 257.85 | 900.78 / 515.83 | 261.41 / 155.36 |

## Run the exact same benchmarks locally

**File: `terminal`**

```bash
node benchmarks/run-all.mjs
bun benchmarks/run-all.mjs
```
