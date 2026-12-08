# Changelog

All notable changes to Vaultline CDN are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.1.0] - 2026-12-08

### Added

- First-run setup wizard for domain, storage, cache, security and API defaults
- Public status page (`/status`) and JSON endpoint (`/api/v1/status`)
- Internationalization with English as source language and German, French, Spanish and Japanese translations
- Language switcher in dashboard, login, setup and status pages
- Optional `SOURCE_URL` for linking the project repository from the dashboard/sidebar/status page
- Open-source community files: contributing guide, code of conduct, security policy, issue/PR templates, Dependabot, CI and GHCR release workflows
- Translation key extraction and parity check scripts

### Changed

- Version is now reported from `APP_VERSION` and defaults to `1.1.0`
- Dashboard copy and UI are English by default
- Settings → System & TLS links back into the setup wizard

### Fixed

- Cache TTL overrides for filenames with spaces/unicode
- Setup state is preserved in settings and shown as first-run onboarding
- Private file serving respects visibility changes immediately (no stale open-file cache)

## [1.0.0] - 2026-12-07

### Added

- Docker Compose stack with nginx CDN origin, Fastify backend, React dashboard, PostgreSQL and Redis
- HTTP/2 and HTTP/3, Brotli, gzip, ETag, Last-Modified and range requests
- File/folder management with drag & drop uploads, previews, signed URLs, renames, moves and deletes
- AVIF/WebP variant generation and content negotiation
- Per-file cache TTL, cache purge, hotlink protection, CORS and optional auth for public files
- REST API with scoped API keys, rate limits, users, roles, quotas and audit log
- Real traffic statistics from nginx access logs
- Backup, restore, update and installation scripts
- Architecture, API, security and operations documentation
