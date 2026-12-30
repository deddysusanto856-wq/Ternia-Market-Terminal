# Ternia Market Terminal

Trading and market-analysis terminal built with Vite. The `main` branch is the canonical source of truth and is connected to the production Vercel project.

## Repository policy

- Pushes to `main` trigger GitHub Actions quality checks and the linked Vercel production deployment.
- Keep application source, lockfiles, API handlers, and server-side proxy code in the repository; do not use a ZIP archive as the long-term source of truth.
- Do not commit credentials, `.env` files, local build output, or generated dependency directories.
- Do not describe a data provider, market feed, indicator, or integration as active until its real request path has passed a live test.

## Quality checks

The CI workflow installs the exact dependency tree with `npm ci`, runs `npm test`, builds with `npm run build`, and verifies the PWA output files. The one-time archive expansion step exists only to migrate the current repository layout; it removes the archive after validating the expanded source and commits the migration to `main`.

The API verification utility is `scripts/verify-api-sync.mjs`. Its catalog covers all 21 financial proxy providers plus Binance (spot and futures), for 22 providers and 23 routes. Run offline catalog/route checks with `npm run test:api-sync:unit`, one live round with `npm run test:api-sync:quick`, or repeated checks with `npm run test:api-sync:full` and `npm run test:api-sync:stress` (10 rounds, 4 concurrent requests). Set `API_SYNC_BASE_URL` to select an origin and `API_SYNC_TIMEOUT_MS` to configure the per-request timeout. Stress mode repeats through the production proxy and reports cache hits; it does not claim that every repeated request reached an upstream provider. HTTP 403/451 region restrictions, rate limits, DNS/network failures, and provider outages remain distinct states with recommended follow-up actions.

## Production

Production site: https://ternia-market-terminal-max.vercel.app

A successful frontend build is not proof that every serverless API route or external provider is healthy. API routes and provider integrations must be verified separately against the deployed production URL.
