# Contributing to Vaultline CDN

Thanks for helping improve a self-hosted CDN. This guide covers the development workflow, architecture boundaries and the standards we use for code, security and translations.

## Ways to contribute

- Bug reports with reproducible steps and redacted logs
- Feature proposals that solve a self-hosting problem
- Translations (see `docs/TRANSLATIONS.md`)
- Documentation, screenshots and operational guides
- Security hardening and tests
- Code: backend, frontend, nginx/CDN or Docker packaging

Please open an issue before starting a large change so we can agree on the approach.

## Development setup

Prerequisites: Node.js 22, npm, Docker with Compose, Python 3 for the integration test.

```bash
git clone <your-fork> vaultline-cdn
cd vaultline-cdn
cp .env.example .env
# set POSTGRES_PASSWORD, APP_SECRET (>= 32 chars), ADMIN_PASSWORD

# Full stack
docker compose up -d --build

# Backend dev server (optional, against local Postgres)
cd backend && npm ci && npm run dev

# Frontend dev server
cd frontend && npm ci && npm run dev
```

The Vite dev server proxies `/api` to `http://localhost:3000`.

## Tests

```bash
cd backend
npm run typecheck
npm test

cd ../frontend
npm run build
node scripts/check-locales.mjs

cd ..
python3 tests/integration.py
```

The integration test starts from an empty instance, creates real files, exercises private/signed delivery, API keys, rate limits, cache TTL, hotlink, CORS, roles and audit, and cleans up after itself. Run it against a disposable stack.

## Project layout

```
backend/   Fastify API, migrations, nginx config generator, stats ingest
cdn/       nginx origin, Brotli build, TLS bootstrap, runtime reload
frontend/  React dashboard, design system, i18n resources
docs/      architecture, API, security, operations, translations
scripts/   install, backup, restore, update
tests/     end-to-end test
```

## Coding guidelines

- TypeScript strict mode; no `any` unless unavoidable and documented.
- Parameterized SQL only. Never interpolate user input into SQL.
- New API routes need: validation, authentication/scope checks, audit event, and an integration test.
- New UI buttons must be connected to the backend. No placeholder APIs or simulated statistics.
- Keep the flat design system: use existing CSS tokens and components; avoid one-off styles.
- Server errors are returned as `{ error: { code, message, details } }`.
- Do not log secrets, session tokens, API key plaintext or signed URLs.

## Commit and pull request conventions

Use short imperative commit subjects (`add setup wizard`, `fix private range requests`). Keep changes focused. A pull request should include:

- What changed and why
- Screenshots for UI changes
- Test commands you ran
- Migration/configuration notes
- Security implications, if any

## Translations

English is the source language. Every new user-facing string must be wrapped in `t("English source", { vars })` and added to every locale file (`de`, `fr`, `es`, `ja`). See `docs/TRANSLATIONS.md` for the workflow and the key extraction tool.

## Reporting security issues

Never open a public issue for a vulnerability. Follow `SECURITY.md`.

## License

By contributing, you agree that your contributions are licensed under the MIT license.
