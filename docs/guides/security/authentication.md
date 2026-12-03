# Authentication

> Strong Argon2id password hashing, strict JWT verification, hashed sessions and API keys, OAuth 2.0 PKCE, and Better Auth.

- **Section**: Authentication & Security
- **Packages**: @forge-fr/auth
- **Version**: v1.0.0
- **Updated**: 2026-11-27
- **HTML URL**: https://github.com/forge-fr/forgejs/docs/security/authentication
- **Markdown URL**: https://github.com/forge-fr/forgejs/docs/security/authentication.md
- **Source**: https://github.com/forge-fr/forgejs/blob/main/docs/data-and-auth.md

## Passwords, JWTs, and hashed sessions

- createArgon2PasswordHasher() enforces OWASP Argon2id strength settings and works seamlessly across Node.js (@node-rs/argon2) and Bun (Bun.password).
- createJwtService() requires an explicit list of allowed algorithms, blocks alg: none, and requires at least 32-byte HMAC secrets.
- Session tokens and API keys are stored only as SHA-256 hashes and compared in constant time to prevent timing attacks.

**File: `src/auth.ts`**

```ts
import { secret } from '@forge-fr/core';
import {
  createArgon2PasswordHasher,
  createJwtService,
  createMemorySessionStore,
  createSessionManager,
} from '@forge-fr/auth';

const hasher = createArgon2PasswordHasher();
const hash = await hasher.hash('CorrectHorseBattery99!');
const valid = await hasher.verify('CorrectHorseBattery99!', hash);

const jwt = createJwtService({
  algorithms: ['HS256'],
  secret: secret('super-secret-signing-key-at-least-32-bytes'),
  issuer: 'https://auth.example.com',
  audience: 'forge-api',
});
const token = await jwt.sign({ sub: 'user-1', role: 'editor' }, { expiresIn: '10m' });

const sessions = createSessionManager({
  store: createMemorySessionStore(),
  idleTtlMs: 30 * 60_000,
  absoluteTtlMs: 24 * 60 * 60_000,
});
```

## Edge password hashing, OAuth 2.0 PKCE, API keys & Better Auth

Beyond Argon2id and JWTs, @forge-fr/auth includes createWebCryptoPasswordHasher() (PBKDF2-SHA256 for Edge runtimes without native Argon2 bindings), S256 OAuth 2.0 PKCE / OIDC helpers (createPkceChallenge, createOAuthState, buildAuthorizationUrl, verifyOAuthCallbackState, verifyOidcIdToken), scoped SHA-256 API keys (createApiKeyManager, createApiKeyAuthStrategy), and first-class Better Auth integration (mountBetterAuth, createBetterAuthStrategy).

**OAuth 2.0 PKCE & Scoped API Keys (`src/auth-oauth-apikey.ts`)**

```ts
import {
  buildAuthorizationUrl,
  createApiKeyAuthStrategy,
  createApiKeyManager,
  createMemoryApiKeyStore,
  createOAuthState,
  createPkceChallenge,
  createWebCryptoPasswordHasher,
} from '@forge-fr/auth';

// 1. Edge-safe password hashing (Cloudflare Workers / Deno Deploy)
const edgeHasher = createWebCryptoPasswordHasher({ iterations: 310_000 });
const edgeHash = await edgeHasher.hash('StrongEdgePass!2026');

// 2. OAuth 2.0 S256 PKCE + CSRF state/nonce bundle
const pkce = await createPkceChallenge();
const stateBundle = createOAuthState();
const authUrl = buildAuthorizationUrl({
  authorizationEndpoint: 'https://accounts.example.com/oauth2/authorize',
  clientId: 'forge-web',
  redirectUri: 'https://app.example.com/auth/callback',
  scope: 'openid profile email',
  state: stateBundle.state,
  nonce: stateBundle.nonce,
  codeChallenge: pkce.codeChallenge,
});

// 3. Scoped API keys (stored as SHA-256 hashes only)
const apiKeys = createApiKeyManager({ store: createMemoryApiKeyStore(), prefix: 'fjs_live' });
const issued = await apiKeys.create({ subject: 'svc-billing', scopes: ['invoices:read'] });
const apiKeyStrategy = createApiKeyAuthStrategy({ manager: apiKeys });
```

**Better Auth Integration (`src/better-auth.ts`)**

```ts
import {
  createAuthMiddleware,
  createBetterAuthStrategy,
  getAuth,
  mountBetterAuth,
  requireAuth,
  type BetterAuthInstanceLike,
} from '@forge-fr/auth';
import { createHttpApp } from '@forge-fr/http';

export function registerBetterAuth(betterAuth: BetterAuthInstanceLike) {
  const app = createHttpApp();

  // Mount Better Auth routes natively under /api/auth/*
  mountBetterAuth(app, betterAuth, '/api/auth');

  // Map Better Auth sessions into ForgeJS AuthIdentity
  app.use(createAuthMiddleware({ strategies: [createBetterAuthStrategy(betterAuth)] }));

  app.get('/api/me', requireAuth(), (ctx) => {
    const identity = getAuth(ctx);
    return ctx.json({ userId: identity?.subject, roles: identity?.roles ?? [] });
  });

  return app;
}
```

- [API Reference: @forge-fr/auth](/api/auth) — All password hashers, JWT/session/API-key strategies, OAuth2 PKCE, and Better Auth exports.
