# ForgeJS Node.js 22 + Multi-Stage Docker API Starter

Production-ready Node.js 22 pure-ESM API packaged with a hardened 3-stage non-root Alpine `Dockerfile`, `docker-compose.yml`, OpenAPI 3.1 docs, OWASP security headers, and `/healthz` + `/readyz` probes.

## Quick Start

```bash
cp .env.example .env
npm install
npm run dev
```

## Build & Run with Docker

```bash
docker compose up --build
curl http://localhost:3000/healthz
curl http://localhost:3000/openapi.json
```
