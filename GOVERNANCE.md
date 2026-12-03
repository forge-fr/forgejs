# Project Governance — ForgeJS (`@forge-fr/*`)

This document defines how technical decisions, pull requests, releases, and maintainership are managed across the 25-package `@forge-fr/*` monorepo.

## Guiding Principles

1. **Zero-Dependency Core:** `@forge-fr/core` and `@forge-fr/router` stay free of third-party runtime dependencies.
2. **Web Standards & Multi-Runtime Portability:** Node.js (`>=22.18`), Bun (`>=1.4`), and Edge runtimes (`@forge-fr/edge`) are first-class targets.
3. **Security by Default:** OWASP ASVS 5.0.0 safeguards documented in [`SECURITY.md`](./SECURITY.md) must never be weakened.
4. **Open & Transparent Decisions:** Significant API changes are discussed openly via GitHub Issues or RFC pull requests.

## Roles

- **Contributors:** Anyone submitting issues, pull requests, tests, benchmarks, or documentation improvements.
- **Triagers:** Community members helping reproduce bugs, label issues, and review documentation.
- **Maintainers:** Core stewards listed in [`MAINTAINERS.md`](./MAINTAINERS.md) with merge and release authority.
- **Security Team:** Maintainers responsible for private advisories and coordinated disclosure under [`SECURITY.md`](./SECURITY.md).

## Decision-Making & RFC Process

- **Minor Fixes & Docs:** Lazy consensus — 1 Maintainer approval plus green CI and automated PR review (`npm run pr:review`).
- **New Features & Adapters:** Public issue or PR with explicit TypeScript contracts, runtime compatibility matrix, and tests; requires at least 1 Maintainer sign-off.
- **Breaking Changes & Core Architecture:** Requires an RFC discussion on [https://github.com/forge-fr/forgejs/issues](https://github.com/forge-fr/forgejs/issues) open for at least 5 business days and consensus among Core Maintainers.

## Release & Versioning Policy

ForgeJS follows **Semantic Versioning (SemVer)** with synchronized monorepo versions across all 25 `@forge-fr/*` packages, published via GitHub Actions with npm OIDC provenance (`--provenance --access public`).

## Code of Conduct

All governance participants are bound by [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md).
