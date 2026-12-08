[English](README.md) · [Deutsch](README.de.md)

# Vaultline CDN

Self-hosted CDN origin with Docker, nginx, PostgreSQL and a FlatUI dashboard. Files, images, videos and documents live under your own domain, are served with HTTP/2, HTTP/3, Brotli, ETag and range requests, and are managed through a REST API.

Open source (MIT) with setup wizard, public status page and translations for English, German, French, Spanish and Japanese.

```
cdn.example.com/images/logo.png
cdn.example.com/videos/intro.mp4
cdn.example.com/documents/manual.pdf
```

The dashboard is not a dummy: uploads, folders, cache TTLs, users, API keys, statistics and settings are wired to the backend. Traffic figures are aggregated from real nginx access logs.

The detailed docs under `docs/` are currently maintained in German; API reference is also available in English inside the dashboard.

---

## Architecture

```
                 ┌─────────────────────────────┐
 Browser / API ──▶│  Dashboard (nginx + React)  │ :8090
                 │  SPA, /api proxy            │
                 └──────────────┬──────────────┘
                                │ internal
                    ┌───────────▼────────────┐        ┌──────────────┐
                    │ Backend (Fastify/Node) │───────▶│ PostgreSQL   │
                    │ Auth, files, stats,    │        │ metadata     │
                    │ nginx configuration    │───────▶│ Redis        │
                    └───────────┬────────────┘        └──────────────┘
                                │ volume /data
          ┌─────────────────────┼─────────────────────────┐
          │                     │                         │
   ┌──────▼──────┐       ┌──────▼──────┐          ┌───────▼───────┐
   │ CDN origin  │       │ Files       │          │ Runtime config│
   │ nginx :8080 │       │ public/     │          │ Cache/CORS/   │
   │ :8443 H2/H3 │       │ private/    │          │ hotlink       │
   └─────────────┘       └─────────────┘          └───────────────┘
```

Detailed decisions, data flow and scaling: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Technology stack and rationale

| Component | Choice | Rationale |
|---|---|---|
| CDN web server | **nginx 1.27** (official Alpine image, dynamic Brotli module) | Proven for static delivery, `sendfile`, range, ETag, HTTP/2/3, gzip/Brotli. Minimal overhead, serves directly from the volume without Node in the hot path. |
| Backend | **Node.js 22 + Fastify 5 + TypeScript** | High throughput for API/streaming, very good multipart handling, strict types. Node ships with scrypt for passwords, so no native auth build is required. |
| Database | **PostgreSQL 16** | Transactions for folder/file operations, `jsonb` for settings/audit, reliable aggregations for statistics. |
| Cache / limits | **Redis 7** | Distributed rate limits; falls back to in-memory automatically on failure. |
| Frontend | **React 18 + Vite + TypeScript + React Query + Recharts** | Fast SPA, typed API layer, real data caching. Custom CSS design system instead of a UI framework for a consistent FlatUI. |
| Deployment | **Docker Compose** | Reproducible on Debian 12+, persistent volumes, healthchecks, logical container separation. |

---

## Feature scope

### File management
- Drag & drop, multi-file uploads with a parallel queue and per-file progress
- Folder tree with breadcrumbs, rename, move, recursive delete
- Image preview, video/audio player, PDF and text preview, metadata
- Public URLs, signed URLs for private files, copy to clipboard
- File details with SHA-256, MIME type, dimensions, cache TTL, visibility
- Collision handling (409) and explicit replace

### CDN origin
- HTTP/2 and HTTP/3 (QUIC) including Alt-Svc
- ETag, Last-Modified, `If-None-Match`/`304`, range requests (`206`)
- Gzip and Brotli (dynamic)
- AVIF/WebP variants on image uploads, content negotiation via `Accept`
- Cache-Control globally and per file, cache purge
- CORS, hotlink protection, signed URLs, optional auth for all files
- Correct MIME types, `X-Content-Type-Options: nosniff`
- HTML/JS/SVG are not executed as active documents (attachment/CSP sandbox)
- Blocklist for executable files, magic-byte checks against disguised uploads

### Administration
- **Setup wizard** for domain, storage, cache, security and API on first login
- **Public status page** at `/status` with health/version data and no sensitive details
- **Multilingual UI**: English (default), German, French, Spanish, Japanese
- Admin login, roles (`admin`, `editor`, `viewer`), user quotas
- API keys with scopes, expiry and their own rate limit
- REST API for upload, files, folders, statistics
- Audit log, session management, password change
- Settings for domain, limits, file types, cache, CORS, hotlink, TLS info

### Operations
- Persistent named volumes, healthchecks, `restart: unless-stopped`
- GitHub Actions CI, GHCR release workflow, Dependabot and community files
- Read-only root filesystems for backend/frontend/CDN, `no-new-privileges`
- Backup/restore/update scripts
- Structured logs, rotating nginx access log, Docker log rotation
- Self-signed TLS out of the box; custom certificates or reverse proxy supported

### What this origin is **not**
A true distributed CDN with multiple PoPs. See the "Origin vs. Edge" section below and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#origin-vs-edge).

---

## Quick start (Debian 12+)

Prerequisites: Docker Engine 24+ with the Compose plugin, `openssl`, `python3` (only for the install script).

```bash
git clone <repository> vaultline-cdn
cd vaultline-cdn
./scripts/install.sh
```

On first run the script creates a `.env` with random secrets and a random admin password, builds the images and starts the stack. Afterwards:

```
Dashboard   http://<server>:8090
CDN (HTTP)  http://<server>:8080
CDN (HTTPS) https://<server>:8443   (self-signed)
```

Manual installation:

```bash
cp .env.example .env
# edit .env: POSTGRES_PASSWORD, APP_SECRET (>= 32 characters), ADMIN_*
docker compose up -d --build
docker compose ps
```

### First steps
1. Sign in with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `.env`.
2. The **setup wizard** opens automatically: set name, CDN domain, upload/storage limits, cache and API. Every step can be changed later; "Skip for now" marks setup as complete.
3. Change the password via the user menu.
4. Upload files, copy the URL, done.
5. For production, also set `CDN_DOMAIN` in `.env`, recreate the containers and put a reverse proxy with Let's Encrypt in front of ports 8090/8080/8443, or place certificates in the volume.
6. Optionally set `SOURCE_URL` in `.env` to link your own repository in the dashboard and on `/status`.

---

## Ports and containers

| Service | Internal | Host (default) | Purpose |
|---|---|---|---|
| `frontend` | 8080 | `ADMIN_PORT` = 8090 | Dashboard, proxies `/api` internally |
| `cdn` | 8080, 8443/tcp, 8443/udp | `CDN_HTTP_PORT` 8080, `CDN_HTTPS_PORT` 8443 | Public origin, HTTP/2, HTTP/3 |
| `backend` | 3000 | – | API, reachable internally only |
| `db` | 5432 | – | PostgreSQL, internal only |
| `redis` | 6379 | – | Rate limits, internal only |
| `permissions` | – | – | one-off volume owner setup |

Volumes:

- `vaultline-cdn_db_data` → PostgreSQL
- `vaultline-cdn_cdn_data` → files, private files, thumbnails, variants, logs, certificates, runtime config

Subdirectories in `cdn_data`:

```
files/            public files (URL path = file path)
files/_variants/  AVIF/WebP variants of public files
private/          private files (only with auth/signed URL)
private/_variants/
thumbs/           dashboard thumbnails (API only)
logs/             nginx access/error logs (source of statistics)
config/           nginx runtime configuration generated by the backend
certs/            TLS certificates, ACME webroot
tmp/              temporary upload files
```

---

## Configuration

All secrets live in `.env` (not in source code) and are injected by Docker Compose.

| Variable | Required | Meaning |
|---|---|---|
| `CDN_DOMAIN` | yes | Public hostname; certificate, server name, URL generation |
| `PUBLIC_BASE_URL` | no | Full base URL, overrides the domain (reverse proxy, different port) |
| `CDN_HTTP_PORT` / `CDN_HTTPS_PORT` / `ADMIN_PORT` | no | Host ports |
| `SOURCE_URL` | no | Link to your own repository (sidebar/status page) |
| `APP_VERSION` | no | Displayed version (default `1.1.0`) |
| `POSTGRES_PASSWORD` | yes | Database password (choose a URL-safe value) |
| `APP_SECRET` | yes | ≥ 32 characters; HMAC for sessions/API keys/signed URLs |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | on first start | Bootstrap admin; used only while no users exist |
| `REDIS_URL` | no | Default `redis://redis:6379` |
| `COOKIE_SECURE` | no | `true` if the dashboard is reachable over HTTPS |
| `LOG_LEVEL` | no | `info` / `debug` |
| `TLS_CERT_PATH`, `TLS_KEY_PATH` | no | Paths inside the CDN container; copied to `/data/certs` when needed |

Runtime settings (domain, upload limits, quota, cache TTL, file types, CORS, hotlink, rate limits, mandatory public auth, session duration) are stored in the database and can be changed in the dashboard. Changes to the nginx runtime config are applied **without a restart** via reload. The setup status (`setupCompleted`) also lives in the settings; the wizard can be reopened under **Settings → System & TLS**.

### TLS

1. **Default:** On first start the CDN container generates a self-signed certificate for `CDN_DOMAIN`.
2. **Custom certificates:** Place `fullchain.pem` and `privkey.pem` in `cdn_data/certs/` (or mount them via `TLS_CERT_PATH`/`TLS_KEY_PATH`) and restart the container. The app detects the certificate and shows "Custom certificate".
3. **Recommended for production:** Caddy/Traefik/nginx as a reverse proxy with Let's Encrypt. The proxy terminates TLS and forwards to `127.0.0.1:8080` (CDN) or `8090` (dashboard). Set `COOKIE_SECURE=true`.

There is deliberately no bundled ACME setup: certificate renewal depends heavily on the DNS/proxy setup. The path `/.well-known/acme-challenge/` is served from `certs/acme/`.

---

## API (summary)

Base: `https://<dashboard-host>/api/v1`. Authentication via API key:

```bash
curl -X POST https://cdn.example.com/api/v1/files \
  -H "Authorization: Bearer cdn_xxxxxxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxx" \
  -F "file=@logo.png" \
  -F "folderPath=images" \
  -F "cacheTtl=86400"
```

Public file: `https://cdn.example.com/images/logo.png`  
Private file: signed URL from the dashboard (`?exp=…&sig=…`) or API key in the `Authorization` header.

Full reference: [docs/API.md](docs/API.md) and the **API documentation** page in the dashboard.

---

## Languages and status page

The UI detects the browser language and can be switched at any time via the globe menu:

| Code | Language |
|---|---|
| `en` | English (source/default) |
| `de` | German |
| `fr` | French |
| `es` | Spanish |
| `ja` | Japanese |

The API reference in the dashboard is intentionally in English (developer documentation). To extend translations: [docs/TRANSLATIONS.md](docs/TRANSLATIONS.md).

`/status` is reachable without login and returns only non-critical metadata (status, version, uptime, CDN domain, TLS mode). As JSON: `GET /api/v1/status`. Ideal for uptime monitors and public status pages.

## Security

- scrypt password hashes, HttpOnly session cookies, CSRF token for all mutating session requests
- API keys stored only as HMAC hash, prefix lookup, scopes, expiry, rate limit
- Upload validation: extension allowlist + magic bytes, size/count limits, quota
- Path normalization against path traversal; leading `.`/`_` reserved
- No execution of uploaded files; dangerous formats only as download/sandbox
- nginx blocks methods other than GET/HEAD/OPTIONS on the origin
- Private files use `auth_request` against the backend; signed URLs with expiry
- Containers: read-only FS, `no-new-privileges`, backend with `cap_drop: ALL`, no DB/backend ports exposed
- SQL exclusively parameterized; no sample data exists

Details and threat model: [docs/SECURITY.md](docs/SECURITY.md).

---

## Operations

```bash
# Status / logs
docker compose ps
docker compose logs -f backend cdn

# Backup (DB + files, excluding logs)
./scripts/backup.sh

# Restore
./scripts/restore.sh backups/2026-01-12-030000

# Update (backup, build, rolling restart)
./scripts/update.sh
```

More topics (healthchecks, certificates, scaling, troubleshooting): [docs/OPERATIONS.md](docs/OPERATIONS.md).

---

## Development and tests

```bash
# Backend
cd backend
npm install
npm run typecheck
npm test
DATABASE_URL=... STORAGE_ROOT=/tmp/cdn APP_SECRET=... npm run dev

# Frontend (Vite proxies /api to localhost:3000)
cd frontend
npm install
npm run dev

# End-to-end against a running stack
python3 tests/integration.py
```

The integration test checks 66 points: login/CSRF, folders, upload, MIME validation, conflicts, public and private delivery, signed URLs, API keys, scopes, rate limits, rename/move/purge, per-file TTL, hotlink, CORS, roles, audit and cleanup.

---

## Origin vs. Edge – transparent

**Implemented locally:** origin cache headers, ETag/Last-Modified, gzip/Brotli, HTTP/2 + HTTP/3, range, AVIF/WebP, signed URLs, CORS, hotlink protection, TLS, rate limits, statistics from access logs.

**Additionally required for a distributed CDN:** anycast/DNS steering, multiple edge locations, replication, central purge API across regions, load balancing, network-wide DDoS mitigation, global observability. This installation is a **single, high-performance origin**; it can be run multiple times behind DNS/anycast, but it does not replace a global edge platform. Cache purge acts at the origin (variants, ETag, Last-Modified); browser caches can only be invalidated via TTL or URL changes.

---

## Project structure

```
backend/            Fastify API, migrations, statistics ingest, nginx config generator
cdn/                nginx origin, Brotli build, runtime reload, TLS bootstrap, error pages
frontend/           React dashboard, design system, setup wizard, i18n, charts
frontend/src/locales/  translations (de, fr, es, ja)
tests/              end-to-end test
scripts/            install, backup, restore, update
docs/               architecture, API, security, operations, translations
.github/            CI, release workflow, Dependabot, issue/PR templates
docker-compose.yml  stack definition
.env.example        documented configuration
CONTRIBUTING.md     development and translation workflow
CODE_OF_CONDUCT.md  community guidelines
SECURITY.md         vulnerability reporting
CHANGELOG.md        version history
Makefile            shortcuts (install, test, backup, locales)
```

## Open source and contributing

The project is released under the MIT license. Contributions are welcome:

- Bug reports with reproducible steps (without secrets)
- Features for self-hosting, security and usability
- Translations and documentation
- Pull requests with tests and screenshots

Please follow `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` and `SECURITY.md`. Do not report security vulnerabilities publicly. CI checks backend types/tests, the frontend build, translation parity and the full Docker integration (66 checks). Releases can be published as container images via the GHCR workflow.

When forking: set `SOURCE_URL` in `.env` to your own repository and replace the `OWNER/REPO` placeholders in `.github/ISSUE_TEMPLATE/config.yml`. The public status page is at `/status`.

```bash
git init -b main
git add .
git commit -m "initial commit"
```

## License

MIT – see [LICENSE](LICENSE). Use at your own risk; review your backup, TLS and monitoring concept before production use.
