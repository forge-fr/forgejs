# ForgeJS — Reproducible Performance Benchmarks (Milestone 7.1)

Published with zero cherry-picking under `TESTING_STRATEGY.md` Section 5: identical 24-route tables, warmup windows, keep-alive concurrency (`24`), isolated subprocess cold-start/memory probes (`5` iterations each), and exact runtime/hardware versions.

How to reproduce identically:
```bash
node benchmarks/run-all.mjs
bun benchmarks/run-all.mjs
```

## Runtime: Node.js v22.23.5

- **OS / CPU / RAM:** Linux 4.19.0-gvisor (x64) · 2 vCPU (unknown) · 4096 MB
- **Versions:** ForgeJS `1.0.0` · Hono `^4.13.22` (`@hono/node-server ^2.1.11`) · Fastify `^5.12.8` · Elysia `^1.4.32` · NestJS Fastify `^12.6.3` (`@nestjs/platform-fastify ^12.6.3`) · Express `^4.21.2` · Zod `^4.6.7` · Tinybench `^6.2.5`

### 1. Live Loopback HTTP Throughput & Latency (`concurrency = 24`, `warmup = 600ms`, `duration = 1200ms`)

| Scenario | Framework | req/s | Total Req | Failed | p50 (ms) | p95 (ms) | p99 (ms) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| GET /json (Static JSON) | **forgejs** | 3,837.23 | 4,614 | 0 | 5.44 | 14.82 | 16.96 |
| GET /json (Static JSON) | **hono** | 3,925.11 | 4,720 | 0 | 5.43 | 11.63 | 16.53 |
| GET /json (Static JSON) | **fastify** | 3,870.83 | 4,654 | 0 | 5.6 | 12.73 | 16.19 |
| GET /json (Static JSON) | **elysia** | 4,026.93 | 4,840 | 0 | 5.26 | 11.32 | 16.4 |
| GET /json (Static JSON) | **nestjs (fastify)** | 3,412.18 | 4,103 | 0 | 6.27 | 14.96 | 16.75 |
| GET /json (Static JSON) | **express** | 2,166.74 | 2,608 | 0 | 9.76 | 21.39 | 23.96 |
| GET /users/:id/posts?limit=15 (Param + Query) | **forgejs** | 3,805.28 | 4,574 | 0 | 5.67 | 8.65 | 18.1 |
| GET /users/:id/posts?limit=15 (Param + Query) | **hono** | 3,787.69 | 4,582 | 0 | 6.04 | 8.53 | 13.4 |
| GET /users/:id/posts?limit=15 (Param + Query) | **fastify** | 4,135.02 | 4,968 | 0 | 5.37 | 7.71 | 13.5 |
| GET /users/:id/posts?limit=15 (Param + Query) | **elysia** | 3,998.15 | 4,805 | 0 | 5.63 | 7.64 | 11.56 |
| GET /users/:id/posts?limit=15 (Param + Query) | **nestjs (fastify)** | 3,580.91 | 4,305 | 0 | 6.37 | 8.27 | 13.67 |
| GET /users/:id/posts?limit=15 (Param + Query) | **express** | 2,271.36 | 2,734 | 0 | 10.26 | 12.98 | 15.41 |
| GET /mw/ping (5-Middleware Chain) | **forgejs** | 4,625.94 | 5,563 | 0 | 4.94 | 6.56 | 10.2 |
| GET /mw/ping (5-Middleware Chain) | **hono** | 4,244.77 | 5,100 | 0 | 5.44 | 7.15 | 9.19 |
| GET /mw/ping (5-Middleware Chain) | **fastify** | 4,577.14 | 5,498 | 0 | 5.03 | 6.43 | 7.32 |
| GET /mw/ping (5-Middleware Chain) | **elysia** | 4,488.38 | 5,396 | 0 | 5.11 | 6.75 | 7.63 |
| GET /mw/ping (5-Middleware Chain) | **nestjs (fastify)** | 3,552.14 | 4,272 | 0 | 6.48 | 8.88 | 10.38 |
| GET /mw/ping (5-Middleware Chain) | **express** | 2,246.65 | 2,709 | 0 | 10.19 | 13.56 | 16.51 |
| POST /items (Zod JSON Validation) | **forgejs** | 3,614.32 | 4,350 | 0 | 6.43 | 7.92 | 11.91 |
| POST /items (Zod JSON Validation) | **hono** | 3,587.74 | 4,310 | 0 | 6.43 | 8.4 | 18.12 |
| POST /items (Zod JSON Validation) | **fastify** | 3,671.84 | 4,415 | 0 | 6.35 | 8.04 | 9.96 |
| POST /items (Zod JSON Validation) | **elysia** | 2,238.24 | 2,697 | 0 | 10.5 | 12.86 | 17.36 |
| POST /items (Zod JSON Validation) | **nestjs (fastify)** | 3,216.83 | 3,871 | 0 | 7.08 | 8.67 | 18.45 |
| POST /items (Zod JSON Validation) | **express** | 1,963.57 | 2,384 | 0 | 11.56 | 14.83 | 22.91 |

### 2. Cold Startup (`5` Isolated Subprocesses) & Memory Footprint

| Framework | Cold Start Median (ms) | Cold Start Range (ms) | Idle RSS (MB) | Idle Heap (MB) | Loaded RSS (MB) | Loaded Heap (MB) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **forgejs** | 191.45 | 186.46–204.86 | 141.66 | 12.69 | 154.81 | 14.18 |
| **hono** | 180.85 | 174.94–187 | 141.19 | 13 | 156.58 | 12.99 |
| **fastify** | 378.14 | 356.8–439.98 | 152.56 | 16.23 | 157.73 | 18.62 |
| **elysia** | 374.43 | 360.33–416.47 | 160.8 | 13.81 | 164.33 | 21.19 |
| **nestjs (fastify)** | 900.78 | 882.54–972.63 | 176 | 26.09 | 195.81 | 33.33 |
| **express** | 261.41 | 247.93–267.3 | 147.02 | 14.13 | 182.36 | 28.43 |

### 3. In-Process Microbenchmarks (`tinybench`)

| Benchmark | ops/sec | Mean (ms) | p75 (ms) | p99 (ms) | Samples |
| :--- | ---: | ---: | ---: | ---: | ---: |
| ForgeJS Radix Router (static + dynamic + 404 match) | 579,219 | 0.0019 | 0.0017 | 0.0029 | 265469 |
| ForgeJS In-Process Static JSON (app.fetch) | 306,148 | 0.0035 | 0.0033 | 0.006 | 143721 |
| Hono In-Process Static JSON (app.fetch) | 130,076 | 0.0086 | 0.0077 | 0.0202 | 58171 |
| Fastify In-Process Static JSON (app.inject) | 25,455 | 0.0572 | 0.049 | 0.1133 | 8742 |
| Elysia In-Process Static JSON (app.handle) | 140,463 | 0.0075 | 0.0071 | 0.0155 | 66346 |
| NestJS (Fastify) In-Process Static JSON (inject) | 18,413 | 0.0767 | 0.0679 | 0.1797 | 6517 |
| Express In-Process Static JSON (inject) | 6,852 | 0.1819 | 0.1648 | 0.3728 | 2764 |
| ForgeJS 5-Middleware Chain (/mw/ping) | 247,782 | 0.0043 | 0.0041 | 0.0062 | 117248 |
| Hono 5-Middleware Chain (/mw/ping) | 97,269 | 0.0117 | 0.0104 | 0.0212 | 42743 |
| Fastify 5-Hook Chain (/mw/ping) | 24,425 | 0.0615 | 0.0508 | 0.1409 | 8127 |
| Elysia 5-Hook Chain (/mw/ping) | 119,704 | 0.0097 | 0.0084 | 0.0208 | 51813 |
| NestJS (Fastify) 5-Middleware Chain (/mw/ping) | 14,187 | 0.1003 | 0.0853 | 0.2035 | 4985 |
| Express 5-Middleware Chain (/mw/ping) | 8,042 | 0.1556 | 0.1358 | 0.28 | 3257 |
| ForgeJS Zod Validated POST (/items) | 49,161 | 0.0238 | 0.0222 | 0.0633 | 21011 |
| Hono Zod Validated POST (/items) | 42,701 | 0.0271 | 0.0234 | 0.0623 | 18454 |
| Fastify Zod Validated POST (/items) | 13,569 | 0.1102 | 0.089 | 0.2196 | 4603 |
| Elysia Zod Validated POST (/items) | 43,313 | 0.0265 | 0.023 | 0.0694 | 18863 |
| NestJS (Fastify) Zod Validated POST (/items) | 10,675 | 0.1246 | 0.1135 | 0.2356 | 4013 |
| Express Zod Validated POST (/items) | 4,212 | 0.2805 | 0.2477 | 0.4298 | 1813 |
| DI Singleton Resolve | 7,571,791 | 0.0002 | 0.0001 | 0.0003 | 2809910 |
| DI Transient Resolve | 3,515,794 | 0.0004 | 0.0004 | 0.0008 | 1251640 |
| DI Request Scope Create + Resolve + Dispose | 1,188,860 | 0.0011 | 0.0009 | 0.0016 | 461631 |
| 5-Module Kernel Boot + Shutdown | 34,855 | 0.0342 | 0.0286 | 0.0759 | 14628 |

## Runtime: Bun 1.4.4

- **OS / CPU / RAM:** Linux 4.19.0-gvisor (x64) · 2 vCPU (unknown) · 4096 MB
- **Versions:** ForgeJS `1.0.0` · Hono `^4.13.22` (`@hono/node-server ^2.1.11`) · Fastify `^5.12.8` · Elysia `^1.4.32` · NestJS Fastify `^12.6.3` (`@nestjs/platform-fastify ^12.6.3`) · Express `^4.21.2` · Zod `^4.6.7` · Tinybench `^6.2.5`

### 1. Live Loopback HTTP Throughput & Latency (`concurrency = 24`, `warmup = 600ms`, `duration = 1200ms`)

| Scenario | Framework | req/s | Total Req | Failed | p50 (ms) | p95 (ms) | p99 (ms) |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| GET /json (Static JSON) | **forgejs** | 5,947.27 | 7,144 | 0 | 3.45 | 7.96 | 16.4 |
| GET /json (Static JSON) | **hono** | 6,291.22 | 7,556 | 0 | 3.36 | 6.63 | 11.67 |
| GET /json (Static JSON) | **fastify** | 5,022.95 | 6,034 | 0 | 4.25 | 8.39 | 16.07 |
| GET /json (Static JSON) | **elysia** | 6,987.42 | 8,397 | 0 | 3 | 6.76 | 11.9 |
| GET /json (Static JSON) | **nestjs (fastify)** | 4,501.26 | 5,417 | 0 | 4.98 | 8.64 | 13.24 |
| GET /json (Static JSON) | **express** | 4,277.16 | 5,141 | 0 | 5.13 | 8.17 | 17.54 |
| GET /users/:id/posts?limit=15 (Param + Query) | **forgejs** | 6,534.87 | 7,855 | 0 | 3.3 | 6.61 | 12.61 |
| GET /users/:id/posts?limit=15 (Param + Query) | **hono** | 6,222.75 | 7,478 | 0 | 3.4 | 6.97 | 14.23 |
| GET /users/:id/posts?limit=15 (Param + Query) | **fastify** | 4,689.7 | 5,640 | 0 | 4.42 | 9.38 | 16.23 |
| GET /users/:id/posts?limit=15 (Param + Query) | **elysia** | 6,254.69 | 7,512 | 0 | 3.3 | 7.15 | 13.42 |
| GET /users/:id/posts?limit=15 (Param + Query) | **nestjs (fastify)** | 4,132.81 | 4,969 | 0 | 5.41 | 8.81 | 12.32 |
| GET /users/:id/posts?limit=15 (Param + Query) | **express** | 3,600.79 | 4,416 | 0 | 5.95 | 11.18 | 20.71 |
| GET /mw/ping (5-Middleware Chain) | **forgejs** | 6,228.92 | 7,575 | 0 | 3.44 | 5.85 | 11.58 |
| GET /mw/ping (5-Middleware Chain) | **hono** | 5,992.08 | 7,200 | 0 | 3.48 | 6.66 | 16.86 |
| GET /mw/ping (5-Middleware Chain) | **fastify** | 4,538.23 | 5,455 | 0 | 4.65 | 10.25 | 15.53 |
| GET /mw/ping (5-Middleware Chain) | **elysia** | 7,098.36 | 8,528 | 0 | 3.08 | 5.12 | 9.82 |
| GET /mw/ping (5-Middleware Chain) | **nestjs (fastify)** | 3,954.61 | 4,752 | 0 | 5.61 | 9.53 | 18.28 |
| GET /mw/ping (5-Middleware Chain) | **express** | 2,610.99 | 3,139 | 0 | 6.14 | 21.75 | 33.13 |
| POST /items (Zod JSON Validation) | **forgejs** | 5,550.66 | 6,667 | 0 | 3.86 | 7.27 | 11.23 |
| POST /items (Zod JSON Validation) | **hono** | 5,674.06 | 6,833 | 0 | 3.73 | 7.38 | 16.02 |
| POST /items (Zod JSON Validation) | **fastify** | 3,925.69 | 4,765 | 0 | 5.58 | 8.9 | 16.48 |
| POST /items (Zod JSON Validation) | **elysia** | 5,434.48 | 6,530 | 0 | 3.78 | 8.1 | 16.81 |
| POST /items (Zod JSON Validation) | **nestjs (fastify)** | 3,434.11 | 4,139 | 0 | 6.07 | 12.08 | 19.95 |
| POST /items (Zod JSON Validation) | **express** | 2,838.13 | 3,415 | 0 | 7.31 | 16.54 | 22.23 |

### 2. Cold Startup (`5` Isolated Subprocesses) & Memory Footprint

| Framework | Cold Start Median (ms) | Cold Start Range (ms) | Idle RSS (MB) | Idle Heap (MB) | Loaded RSS (MB) | Loaded Heap (MB) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| **forgejs** | 72.7 | 66.05–109.04 | 184.35 | 2.62 | 194.64 | 8.14 |
| **hono** | 60.79 | 56.23–76.26 | 182.59 | 2.31 | 211.62 | 7.92 |
| **fastify** | 257.85 | 247.59–261.96 | 190.64 | 6.45 | 216.2 | 9.63 |
| **elysia** | 132.49 | 115.51–144.19 | 186.94 | 3.31 | 210.69 | 8.66 |
| **nestjs (fastify)** | 515.83 | 491.73–526.36 | 207.59 | 11.19 | 240.69 | 14.22 |
| **express** | 155.36 | 150.79–168.59 | 186.44 | 4.48 | 212.44 | 7.77 |

### 3. In-Process Microbenchmarks (`tinybench`)

| Benchmark | ops/sec | Mean (ms) | p75 (ms) | p99 (ms) | Samples |
| :--- | ---: | ---: | ---: | ---: | ---: |
| ForgeJS Radix Router (static + dynamic + 404 match) | 613,412 | 0.0023 | 0.0016 | 0.016 | 216491 |
| ForgeJS In-Process Static JSON (app.fetch) | 759,025 | 0.002 | 0.0015 | 0.0208 | 248485 |
| Hono In-Process Static JSON (app.fetch) | 475,506 | 0.0029 | 0.0023 | 0.021 | 171612 |
| Fastify In-Process Static JSON (app.inject) | 34,544 | 0.0487 | 0.0387 | 0.3048 | 10263 |
| Elysia In-Process Static JSON (app.handle) | 900,146 | 0.0019 | 0.0012 | 0.0213 | 264562 |
| NestJS (Fastify) In-Process Static JSON (inject) | 27,131 | 0.0516 | 0.0473 | 0.1908 | 9690 |
| Express In-Process Static JSON (inject) | 23,635 | 0.0826 | 0.0573 | 1.0482 | 6051 |
| ForgeJS 5-Middleware Chain (/mw/ping) | 417,336 | 0.0039 | 0.0028 | 0.0301 | 126869 |
| Hono 5-Middleware Chain (/mw/ping) | 195,052 | 0.0068 | 0.0057 | 0.0386 | 74057 |
| Fastify 5-Hook Chain (/mw/ping) | 37,219 | 0.0367 | 0.0333 | 0.135 | 13628 |
| Elysia 5-Hook Chain (/mw/ping) | 623,294 | 0.0034 | 0.0018 | 0.0256 | 148245 |
| NestJS (Fastify) 5-Middleware Chain (/mw/ping) | 23,866 | 0.0611 | 0.0487 | 0.263 | 8177 |
| Express 5-Middleware Chain (/mw/ping) | 24,576 | 0.0539 | 0.0452 | 0.1833 | 9285 |
| ForgeJS Zod Validated POST (/items) | 80,480 | 0.0191 | 0.0141 | 0.0744 | 26243 |
| Hono Zod Validated POST (/items) | 204,867 | 0.0066 | 0.0053 | 0.0378 | 75649 |
| Fastify Zod Validated POST (/items) | 20,783 | 0.0665 | 0.0572 | 0.1936 | 7515 |
| Elysia Zod Validated POST (/items) | 179,456 | 0.0088 | 0.0062 | 0.0529 | 56666 |
| NestJS (Fastify) Zod Validated POST (/items) | 14,759 | 0.0969 | 0.0789 | 0.4036 | 5161 |
| Express Zod Validated POST (/items) | 12,457 | 0.1113 | 0.0996 | 0.4041 | 4629 |
| DI Singleton Resolve | 6,239,066 | 0.0002 | 0.0002 | 0.0015 | 2293680 |
| DI Transient Resolve | 3,807,808 | 0.0004 | 0.0003 | 0.0022 | 1306249 |
| DI Request Scope Create + Resolve + Dispose | 1,294,504 | 0.0011 | 0.0009 | 0.0043 | 450696 |
| 5-Module Kernel Boot + Shutdown | 33,362 | 0.0343 | 0.033 | 0.1142 | 14573 |
