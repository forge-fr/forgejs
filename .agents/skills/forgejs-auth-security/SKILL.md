---
name: forgejs-auth-security
description: Implement secure authentication, RBAC/ABAC tenant isolation, and OWASP ASVS 5.0.0 controls with @forge-fr/auth, @forge-fr/authorization, and @forge-fr/security.
---

# ForgeJS Auth & OWASP Security Skill (v1.1.0)

## Rules
1. Use `@forge-fr/auth` for Argon2id password hashing, JWT issuance/verification (explicit algorithm pinning), HttpOnly cookie sessions, API keys, and OAuth2 PKCE.
2. Enforce tenant isolation and resource ownership on every mutating or private read route using `@forge-fr/authorization` (supports `string | number` IDs and custom error messages).
3. Protect state-changing endpoints with `@forge-fr/security` middleware (security headers, rate limiter, CSRF Fetch Metadata, and SSRF-validated outbound fetch).
4. Validate uploaded files by magic bytes and enforce path confinement via `@forge-fr/storage`.
5. Never set `expose: true` on internal 5xx `ForgeError` instances and never log secrets or Authorization headers.
