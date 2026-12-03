# Changelog

All notable changes to `@forge-fr/client` will be documented in this file.

## [1.0.0]

### Added
- Zero-dependency End-to-End Type-Safe RPC Client (`createClient<AppType>(baseUrl, options)`).
- Chained typed route builder (`createTypedApp(httpApp)`) capturing `params`, `query`, `headers`, `body`, and `response` types directly from `@forge-fr/http` handlers, `@forge-fr/validation` `validatedHandler()`, and `@forge-fr/openapi` `validatedOpenApiHandler()`.
- Shared declarative contract helpers (`defineContract()`, `defineRoute()`, `mountContract()`) for schema-first backend/frontend sharing.
- Hierarchical path Proxy (`client.api.users[':id'].$get(...)`, `.$post(...)`, `.$url(...)`) plus direct template-string `client.request(method, path, init)`.
- Typed `TypedClientResponse<T>` with `.json()`, `.unwrap()`, and structured `ForgeClientError` parsing ForgeJS error envelopes.
- Built-in timeout (`timeoutMs`), idempotent retries with backoff, dynamic/async headers, request/response/error interceptors, and direct in-memory `fetch: app.fetch` transport.
