# Arsitektur Inti, Dependency Injection & Sistem Plugin ForgeJS

Arsitektur ForgeJS memisahkan tiga lapisan secara tegas agar logika bisnis tidak bergantung pada detail runtime Node.js atau Bun:

1. **Framework Core (`@forge-fr/core`, `@forge-fr/router`, `@forge-fr/http`):** Murni Web Standards tanpa import `node:*` atau global `Bun`.
2. **Adapter Layer (`@forge-fr/node`, `@forge-fr/bun`, `@forge-fr/edge`):** Menghubungkan mesin HTTP ke `node:http`, `Bun.serve()`, maupun WinterCG / Cloudflare Workers / Deno.
3. **Infrastructure & Security Layers:** Modul siap produksi untuk database, auth, otorisasi, keamanan, observabilitas, cache, queue (Memory/Redis/PostgreSQL `SKIP LOCKED`), dan storage.

## Enkapsulasi Modul & Lifecycle 7-Tahap Kernel

Setiap modul hanya mengekspos provider yang didaftarkan di `exports`, sedangkan provider internal tetap terisolasi. Anda dapat mendefinisikan `controllers` dan `metadata` bertipe langsung di `defineModule()`, melakukan wiring DI sinkron sebelum I/O via `kernel.prepare()`, serta memanggil `kernel.resolve()` langsung di instance kernel:

```ts forge-example
import assert from 'node:assert/strict';
import { createEventDispatcher, createKernel, createToken, defineModule } from '@forge-fr/core';

interface DomainEvents {
  'modul.siap': { nama: string };
}

const RahasiaToken = createToken<string>('internal.rahasia');
const LayananToken = createToken<{ baca(): string }>('publik.layanan');
class IntiController {
  public readonly path = '/inti';
}

const ModulInti = defineModule<{ prefix: string }>({
  name: 'inti',
  providers: [
    { token: RahasiaToken, useValue: 'internal-saja' },
    {
      token: LayananToken,
      useFactory: (r) => ({ baca: () => `ok:${r.resolve(RahasiaToken).length}` }),
    },
  ],
  exports: [LayananToken],
  controllers: [IntiController],
  metadata: { prefix: '/api/inti' },
});

const kernel = createKernel({ modules: [ModulInti] });
await kernel.prepare();
assert.equal(kernel.resolve(LayananToken).baca(), 'ok:13');
assert.equal(ModulInti.metadata?.prefix, '/api/inti');

await kernel.start();
assert.equal(kernel.state, 'ready');

const bus = createEventDispatcher<DomainEvents>();
let diterima = '';
bus.on('modul.siap', (e) => {
  diterima = e.nama;
});
await bus.emit('modul.siap', { nama: 'inti' });
assert.equal(diterima, 'inti');

await kernel.dispose();
```

## Arsitektur Hot-Path Berkinerja Tinggi (Node.js 22 & Bun 1.4)

Mesin HTTP dan adapter runtime ForgeJS menerapkan arsitektur optimasi jalur kritis (*hot-path*) Fase 2 tanpa mengorbankan kompatibilitas Web Standards:

1. **O(1) `staticByMethod` Sebelum Normalisasi & Radix Scratch Buffer (`@forge-fr/router`):** Rute statis dicocokkan langsung pada `staticByMethod[method]?.get(rawPath)` sebelum `normalizePathname()`, sementara pencocokan Radix dinamis memakai ulang array penampung (*scratch captures*) tanpa alokasi baru.
2. **Slicing URL Tanpa Alokasi, `ForgeContext` Ringkas & Lazy `requestId` (`@forge-fr/http`):** Ekstraksi `pathname` dan `query` dilakukan dengan operasi string langsung tanpa `new URL()` atau `URLSearchParams`. `ForgeContextImpl` memisahkan 13 field panas dari *cold state* (`url`, `query`, `headers`, `logger`, `signal`, `scope`), serta membangkitkan `requestId` / header `x-request-id` secara *lazy* (saat diakses, saat error, atau saat `trustRequestId: true`).
3. **Lazy Node `FastResponse`, `ctx.jsonString()`, & Pre-Allocated Bun `Headers` (`@forge-fr/http`):** Di Node.js, `FastResponse` berbasis `Response.prototype` menunda alokasi `_fastHeaders` untuk melewati overhead konstruktor C++ Undici; di Bun, `ctx.json()` memakai `Response.json()` dan helper `ctx.jsonString()` melewati `JSON.stringify` untuk payload yang sudah terserialisasi, serta header statis memakai preset teralokasi awal dengan isolasi mutasi penuh.
4. **Inline Route Pipeline Cache, Bounded Body Fast-Path & `compileFastValidator` (`@forge-fr/http`, `@forge-fr/validation`):** Pipeline middleware di-cache langsung pada objek rute (`route._pipelineRun`, menggantikan `WeakMap`) secara sinkron-pertama. `compileFastValidator()` memanfaatkan `schema.safeParse()` langsung pada Zod v4 (`2.6x` lebih cepat) dipadukan dengan single-pass bounded JSON reader (`readBoundedJsonBodyUnchecked` dengan *unrolled single-chunk fast path*) dan pemindaian string anti-prototype-pollution di memori, dengan *fallback* otomatis ke Standard Schema `validate()` untuk skema async, Valibot, maupun ArkType.
5. **Lazy `FastNodeRequest` (`@forge-fr/node`) & Native `Bun.serve({ routes })` (`@forge-fr/bun`):** `FastNodeRequest` mengimplementasikan metadata dengan alokasi lazy untuk header statis serta `trySetNodeContentLength()` pada `writeFastResponseSync`. `BunAdapter` mengompilasi rute tanpa parameter langsung ke tabel `routes` native `Bun.serve()` (`staticRoutes: true` default — terbukti ~`3.7%` lebih cepat pada uji A/B, atau `{ staticRoutes: false }` untuk opt-out), menjalankan mode HTTP murni saat rute WebSocket kosong, serta melacak request aktif lewat counter integer `inFlightCount`.

Hasil benchmark terverifikasi 6 framework (`benchmarks/RESULTS.md` vs Elysia, Hono, Fastify, NestJS Fastify, & Express):
- **Node.js `v22.23.5`:** **#1 tercepat** di **ketiga microbenchmark in-process** (`306,148 ops/sec` Static JSON — `2.18x` Elysia, `2.35x` Hono, `12.0x` Fastify, `16.6x` NestJS, `44.7x` Express; `247,782 ops/sec` 5-Middleware; `49,161 ops/sec` Zod POST), **#1 Live HTTP 5-Middleware** (`4,625.94 req/s`, mengungguli Fastify & Elysia), `3,837.23 req/s` Static JSON, serta cold startup terisolasi **`191.45 ms`** (`1.96x` lebih cepat dari Elysia/Fastify & `4.7x` dari NestJS).
- **Bun `1.4.4`:** **#1 Live HTTP Param+Query** (`6,534.87 req/s`, mengungguli Elysia & Hono), `759,025 ops/sec` in-process Static JSON (`1.60x` Hono & `22.0x` Fastify), `417,336 ops/sec` 5-Middleware (`2.14x` Hono), mengungguli Fastify, NestJS, & Express di keempat skenario Live HTTP (serta mengungguli Elysia pada Live Zod POST `5,550.66 req/s` dengan `p99` terbaik `11.23 ms`), cold startup terisolasi **`72.70 ms`** (`1.82x` lebih cepat dari Elysia, `3.55x` Fastify, `7.10x` NestJS), serta **loaded RSS terhemat** di Bun (`194.64 MB` loaded RSS, `8.14 MB` loaded heap).

