# Ternia Market Terminal

Trading and market-analysis terminal built with Vite. The `main` branch is the canonical source of truth and is connected to the production Vercel project.

## Repository policy

- Pushes to `main` trigger GitHub Actions quality checks and the linked Vercel production deployment.
- Keep application source, lockfiles, API handlers, and server-side proxy code in the repository; do not use a ZIP archive as the long-term source of truth.
- Do not commit credentials, `.env` files, local build output, or generated dependency directories.
- Do not describe a data provider, market feed, indicator, or integration as active until its real request path has passed a live test.

## Quality checks

The CI workflow installs the exact dependency tree with `npm ci`, runs `npm test`, builds with `npm run build`, and verifies the PWA output files. The one-time archive expansion step exists only to migrate the current repository layout; it removes the archive after validating the expanded source and commits the migration to `main`.

The API verification utility is `scripts/verify-api-sync.mjs`. Run it against the production origin with `npm run test:api-sync:quick`; use `--mode full` or `--mode stress` for repeated provider checks. HTTP 403/451 region restrictions, rate limits, and provider outages must remain visible as distinct states; they must never be reported as successful synchronization.

## Production

Production site: https://ternia-market-terminal-max.vercel.app

A successful frontend build is not proof that every serverless API route or external provider is healthy. API routes and provider integrations must be verified separately against the deployed production URL.
