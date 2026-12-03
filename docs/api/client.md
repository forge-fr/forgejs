# @forge-fr/client

> Zero-dependency End-to-End Type-Safe RPC Client, createTypedApp() chained route builder, and schema-first defineContract()/mountContract() helpers for browsers, Node.js, Bun, and Edge.

- **Version**: v1.1.0
- **Layer**: Tooling / CLI
- **Category**: tooling
- **Tarball**: 14.2 kB (24 files)
- **Internal deps**: none
- **Runtime deps**: zero runtime dependencies
- **Peer deps**: none
- **HTML URL**: https://github.com/forge-fr/forgejs/api/client
- **Markdown URL**: https://github.com/forge-fr/forgejs/api/client.md

## Installation

```bash
# Add once to .npmrc: @forge-fr:registry=https://npm.pkg.github.com
npm install @forge-fr/client
```

## Runtime & Error Semantics

- **Runtime**: Zero third-party runtime dependencies and zero node:* or Bun globals. Runs identically in browsers, Node.js >=22.18.0, Bun >=1.4.0, and WinterCG Edge.
- **Errors**: Parses canonical ForgeJS { error: { code, message, details, requestId } } envelopes into ForgeClientError, throws ForgeClientTimeoutError on request timeouts, and blocks path traversal / NUL bytes with ForgeClientParamError.

## Usage Example

```ts
import { createHttpApp } from '@forge-fr/http';
import { validatedHandler } from '@forge-fr/validation';
import { createTypedApp, createClient } from '@forge-fr/client';
import { z } from 'zod';

const api = createTypedApp(createHttpApp()).get(
  '/api/users/:id',
  validatedHandler(
    {
      params: z.object({ id: z.string() }),
      response: z.object({ id: z.string(), name: z.string() }),
    },
    (_ctx, { params }) => ({ id: params.id, name: 'Ada Lovelace' }),
  ),
);

const client = createClient<typeof api>('https://api.example.com', { fetch: api.fetch });
const user = await client.api.users[':id'].$get({ params: { id: 'usr_1' } }).then((r) => r.unwrap());
```

## Public Exports

### End-to-End RPC Client & Typed App Builder

- **Values**: `createClient`, `createTypedApp`, `defineRoute`, `defineContract`, `mountContract`
- **Types**: `RpcClient`, `TypedApp`, `TypedClientResponse`, `ForgeClientOptions`, `RetryOptions`, `HeadersProvider`, `FetchLike`, `RequestInterceptorContext`, `ResponseInterceptorContext`, `ErrorInterceptorContext`, `InferRequest`, `InferResponse`, `ExtractPathParams`, `RouteContract`, `ContractRouteDefinition`, `ContractHandlers`, `StandardSchemaLike`

### Structured Errors & Safe URL Helpers

- **Values**: `ForgeClientError`, `ForgeClientTimeoutError`, `ForgeClientParamError`, `isForgeErrorEnvelope`, `parseForgeErrorResponse`, `buildRequestUrl`, `interpolatePath`, `joinRoutePaths`, `normalizeBaseUrl`, `normalizeRoutePath`, `serializeQueryParams`
- **Types**: `ForgeClientErrorInit`, `ForgeErrorEnvelope`, `ForgeErrorEnvelopeBody`, `QueryPrimitive`, `QueryRecord`, `QueryValue`
