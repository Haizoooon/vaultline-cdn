[English](README.md) · [Deutsch](README.de.md)

# Vaultline CDN

Selbst gehosteter CDN-Origin mit Docker, nginx, PostgreSQL und einem FlatUI-Dashboard. Dateien, Bilder, Videos und Dokumente liegen unter einer eigenen Domain, werden mit HTTP/2, HTTP/3, Brotli, ETag und Range-Requests ausgeliefert und über eine REST-API verwaltet.

Open Source (MIT) mit Setup-Wizard, öffentlicher Statusseite und Übersetzungen für Englisch, Deutsch, Französisch, Spanisch und Japanisch.

```
cdn.meinedomain.de/images/logo.png
cdn.meinedomain.de/videos/intro.mp4
cdn.meinedomain.de/dokumente/handbuch.pdf
```

Das Dashboard ist kein Dummy: Uploads, Ordner, Cache-TTLs, Benutzer, API-Keys, Statistiken und Einstellungen sind mit dem Backend verbunden. Traffic-Zahlen werden aus echten nginx-Access-Logs aggregiert.

Die ausführlichen Dokumente unter `docs/` sind derzeit auf Deutsch; die API-Referenz ist zusätzlich auf Englisch im Dashboard verfügbar.

---

## Architektur

```
                 ┌─────────────────────────────┐
 Browser / API ──▶│  Dashboard (nginx + React)  │ :8090
                 │  SPA, /api-Proxy            │
                 └──────────────┬──────────────┘
                                │ intern
                    ┌───────────▼────────────┐        ┌──────────────┐
                    │ Backend (Fastify/Node) │───────▶│ PostgreSQL   │
                    │ Auth, Dateien, Stats,  │        │ Metadaten    │
                    │ nginx-Konfiguration    │───────▶│ Redis        │
                    └───────────┬────────────┘        └──────────────┘
                                │ Volume /data
          ┌─────────────────────┼─────────────────────────┐
          │                     │                         │
   ┌──────▼──────┐       ┌──────▼──────┐          ┌───────▼───────┐
   │ CDN-Origin  │       │ Dateien     │          │ Runtime-Config│
   │ nginx :8080 │       │ public/     │          │ Cache/CORS/   │
   │ :8443 H2/H3 │       │ private/    │          │ Hotlink       │
   └─────────────┘       └─────────────┘          └───────────────┘
```

Detaillierte Entscheidungen, Datenfluss und Skalierung: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

### Technologie-Stack und Begründung

| Komponente | Wahl | Begründung |
|---|---|---|
| CDN-Webserver | **nginx 1.27** (offizielles Alpine-Image, dynamisches Brotli-Modul) | Bewährt für statische Auslieferung, `sendfile`, Range, ETag, HTTP/2/3, gzip/Brotli. Minimaler Overhead, direktes Serving aus dem Volume ohne Node im Hot Path. |
| Backend | **Node.js 22 + Fastify 5 + TypeScript** | Hoher Durchsatz für API/Streaming, sehr gutes Multipart-Handling, strikte Typen. Node bringt scrypt für Passwörter mit, kein nativer Auth-Build nötig. |
| Datenbank | **PostgreSQL 16** | Transaktionen für Ordner-/Dateioperationen, `jsonb` für Einstellungen/Audit, belastbare Aggregationen für Statistiken. |
| Cache / Limits | **Redis 7** | Verteilte Rate-Limits; fällt bei Ausfall automatisch auf In-Memory zurück. |
| Frontend | **React 18 + Vite + TypeScript + React Query + Recharts** | Schnelle SPA, typisierte API-Schicht, echtes Daten-Caching. Eigenes CSS-Designsystem statt UI-Framework für ein konsistentes FlatUI. |
| Deployment | **Docker Compose** | Reproduzierbar auf Debian 12+, persistente Volumes, Healthchecks, logische Trennung der Container. |

---

## Funktionsumfang

### Dateiverwaltung
- Drag & Drop, Mehrfach-Uploads mit paralleler Warteschlange und Fortschritt pro Datei
- Ordnerbaum mit Breadcrumbs, Umbenennen, Verschieben, rekursivem Löschen
- Bilder-Vorschau, Video-/Audio-Player, PDF- und Text-Vorschau, Metadaten
- Öffentliche URLs, signierte URLs für private Dateien, Copy-to-Clipboard
- Datei-Details mit SHA-256, MIME-Type, Dimensionen, Cache-TTL, Sichtbarkeit
- Kollisionsbehandlung (409) und explizites Ersetzen

### CDN-Origin
- HTTP/2 und HTTP/3 (QUIC) inkl. Alt-Svc
- ETag, Last-Modified, `If-None-Match`/`304`, Range-Requests (`206`)
- Gzip und Brotli (dynamisch)
- AVIF/WebP-Varianten bei Bild-Uploads, Content Negotiation über `Accept`
- Cache-Control global und pro Datei, Cache-Purge
- CORS, Hotlink-Schutz, signierte URLs, optional Auth für alle Dateien
- Korrekte MIME-Types, `X-Content-Type-Options: nosniff`
- HTML/JS/SVG werden nicht als aktive Dokumente ausgeführt (Attachment/CSP-Sandbox)
- Blockliste für ausführbare Dateien, Magic-Byte-Prüfung gegen getarnte Uploads

### Verwaltung
- **Setup-Wizard** für Domain, Speicher, Cache, Sicherheit und API beim ersten Login
- **Öffentliche Statusseite** unter `/status` mit Health-/Versionsdaten ohne sensible Details
- **Mehrsprachige UI**: Englisch (Standard), Deutsch, Französisch, Spanisch, Japanisch
- Admin-Login, Rollen (`admin`, `editor`, `viewer`), Benutzerkontingente
- API-Keys mit Scopes, Ablaufdatum und eigenem Rate-Limit
- REST-API für Upload, Dateien, Ordner, Statistiken
- Audit-Log, Sitzungsverwaltung, Passwortwechsel
- Einstellungen für Domain, Limits, Dateitypen, Cache, CORS, Hotlink, TLS-Info

### Betrieb
- Persistente benannte Volumes, Healthchecks, `restart: unless-stopped`
- GitHub Actions CI, GHCR-Release-Workflow, Dependabot und Community-Dateien
- Read-only Root-Dateisysteme für Backend/Frontend/CDN, `no-new-privileges`
- Backup-/Restore-/Update-Skripte
- Strukturierte Logs, rotierender nginx-Access-Log, Docker-Log-Rotation
- Self-signed TLS out of the box; eigene Zertifikate oder Reverse-Proxy möglich

### Was dieser Origin **nicht** ist
Ein echtes verteiltes CDN mit mehreren PoPs. Siehe Abschnitt „Origin vs. Edge“ unten und [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#origin-vs-edge).

---

## Schnellstart (Debian 12+)

Voraussetzungen: Docker Engine 24+ mit Compose-Plugin, `openssl`, `python3` (nur für das Install-Skript).

```bash
git clone <repository> vaultline-cdn
cd vaultline-cdn
./scripts/install.sh
```

Das Skript erzeugt beim ersten Lauf eine `.env` mit zufälligen Secrets und einem zufälligen Admin-Passwort, baut die Images und startet den Stack. Danach:

```
Dashboard   http://<server>:8090
CDN (HTTP)  http://<server>:8080
CDN (HTTPS) https://<server>:8443   (self-signed)
```

Manuelle Installation:

```bash
cp .env.example .env
# .env bearbeiten: POSTGRES_PASSWORD, APP_SECRET (>= 32 Zeichen), ADMIN_*
docker compose up -d --build
docker compose ps
```

### Erste Schritte
1. Mit `ADMIN_EMAIL` / `ADMIN_PASSWORD` aus der `.env` anmelden.
2. Der **Setup-Wizard** öffnet sich automatisch: Name, CDN-Domain, Upload-/Speicherlimits, Cache und API festlegen. Jeder Schritt ist später änderbar; „Skip for now“ markiert das Setup als erledigt.
3. Passwort über das Benutzermenü ändern.
4. Dateien hochladen, URL kopieren, fertig.
5. Für Produktion `CDN_DOMAIN` auch in `.env` setzen, Container neu erzeugen und einen Reverse-Proxy mit Let's-Encrypt vor die Ports 8090/8080/8443 setzen oder Zertifikate ins Volume legen.
6. Optional `SOURCE_URL` in `.env` setzen, um das eigene Repository im Dashboard und auf `/status` zu verlinken.

---

## Ports und Container

| Service | Intern | Host (Default) | Zweck |
|---|---|---|---|
| `frontend` | 8080 | `ADMIN_PORT` = 8090 | Dashboard, proxied `/api` intern |
| `cdn` | 8080, 8443/tcp, 8443/udp | `CDN_HTTP_PORT` 8080, `CDN_HTTPS_PORT` 8443 | öffentlicher Origin, HTTP/2, HTTP/3 |
| `backend` | 3000 | – | API, nur intern erreichbar |
| `db` | 5432 | – | PostgreSQL, nur intern |
| `redis` | 6379 | – | Rate-Limits, nur intern |
| `permissions` | – | – | einmaliger Volume-Owner-Setup |

Volumes:

- `vaultline-cdn_db_data` → PostgreSQL
- `vaultline-cdn_cdn_data` → Dateien, private Dateien, Thumbnails, Varianten, Logs, Zertifikate, Runtime-Config

Unterverzeichnisse in `cdn_data`:

```
files/            öffentliche Dateien (URL-Pfad = Dateipfad)
files/_variants/  AVIF/WebP-Varianten öffentlicher Dateien
private/          private Dateien (nur mit Auth/signierter URL)
private/_variants/
thumbs/           Dashboard-Vorschaubilder (nur über API)
logs/             nginx access/error logs (Quelle der Statistik)
config/           vom Backend generierte nginx-Runtime-Konfiguration
certs/            TLS-Zertifikate, ACME-Webroot
tmp/              Upload-Zwischendateien
```

---

## Konfiguration

Alle Geheimnisse liegen in `.env` (nicht im Quellcode) und werden von Docker Compose injiziert.

| Variable | Pflicht | Bedeutung |
|---|---|---|
| `CDN_DOMAIN` | ja | Öffentlicher Hostname; Zertifikat, Server-Name, URL-Generierung |
| `PUBLIC_BASE_URL` | nein | Vollständige Basis-URL, überschreibt Domain (Reverse-Proxy, anderer Port) |
| `CDN_HTTP_PORT` / `CDN_HTTPS_PORT` / `ADMIN_PORT` | nein | Host-Ports |
| `SOURCE_URL` | nein | Link zum eigenen Repository (Sidebar/Statusseite) |
| `APP_VERSION` | nein | Angezeigte Version (Default `1.1.0`) |
| `POSTGRES_PASSWORD` | ja | Datenbank-Passwort (URL-sicher wählen) |
| `APP_SECRET` | ja | ≥ 32 Zeichen; HMAC für Sessions/API-Keys/signierte URLs |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | beim ersten Start | Bootstrap-Admin; nur genutzt, solange keine Benutzer existieren |
| `REDIS_URL` | nein | Default `redis://redis:6379` |
| `COOKIE_SECURE` | nein | `true`, wenn das Dashboard über HTTPS erreichbar ist |
| `LOG_LEVEL` | nein | `info` / `debug` |
| `TLS_CERT_PATH`, `TLS_KEY_PATH` | nein | Pfade im CDN-Container; werden bei Bedarf nach `/data/certs` kopiert |

Laufzeit-Einstellungen (Domain, Upload-Limits, Quota, Cache-TTL, Dateitypen, CORS, Hotlink, Rate-Limits, öffentliche Auth-Pflicht, Sessiondauer) liegen in der Datenbank und sind im Dashboard änderbar. Änderungen an der nginx-Runtime-Config werden **ohne Neustart** per Reload übernommen. Der Setup-Status (`setupCompleted`) liegt ebenfalls in den Einstellungen; der Wizard lässt sich unter **Einstellungen → System & TLS** erneut öffnen.

### TLS

1. **Standard:** Der CDN-Container erzeugt beim ersten Start ein self-signed Zertifikat für `CDN_DOMAIN`.
2. **Eigene Zertifikate:** `fullchain.pem` und `privkey.pem` nach `cdn_data/certs/` legen (oder über `TLS_CERT_PATH`/`TLS_KEY_PATH` mounten) und den Container neu starten. Die App erkennt das Zertifikat und zeigt „Eigenes Zertifikat“.
3. **Empfohlen für Produktion:** Caddy/Traefik/nginx als Reverse-Proxy mit Let's Encrypt. Der Proxy terminiert TLS und leitet an `127.0.0.1:8080` (CDN) bzw. `8090` (Dashboard) weiter. `COOKIE_SECURE=true` setzen.

Ein mitgeliefertes ACME-Setup gibt es bewusst nicht: Zertifikatserneuerung ist stark vom DNS-/Proxy-Setup abhängig. Der Pfad `/.well-known/acme-challenge/` wird aus `certs/acme/` bedient.

---

## API (Kurzfassung)

Basis: `https://<dashboard-host>/api/v1`. Authentifizierung per API-Key:

```bash
curl -X POST https://cdn.example.com/api/v1/files \
  -H "Authorization: Bearer cdn_xxxxxxxxxxxx_xxxxxxxxxxxxxxxxxxxxxxxx" \
  -F "file=@logo.png" \
  -F "folderPath=images" \
  -F "cacheTtl=86400"
```

Öffentliche Datei: `https://cdn.example.com/images/logo.png`  
Private Datei: signierte URL aus dem Dashboard (`?exp=…&sig=…`) oder API-Key im `Authorization`-Header.

Vollständige Referenz: [docs/API.md](docs/API.md) und die Seite **API-Dokumentation** im Dashboard.

---

## Sprachen und Statusseite

Die UI erkennt die Browsersprache und lässt sich jederzeit über das Globus-Menü umstellen:

| Code | Sprache |
|---|---|
| `en` | English (Quelle/Default) |
| `de` | Deutsch |
| `fr` | Français |
| `es` | Español |
| `ja` | 日本語 |

Die API-Referenz im Dashboard ist bewusst englisch (Entwicklerdokumentation). Übersetzungen erweitern: [docs/TRANSLATIONS.md](docs/TRANSLATIONS.md).

`/status` ist ohne Login erreichbar und liefert nur unkritische Metadaten (Status, Version, Uptime, CDN-Domain, TLS-Modus). Als JSON: `GET /api/v1/status`. Ideal für Uptime-Monitore und öffentliche Statusseiten.

## Sicherheit

- scrypt-Passwort-Hashes, HttpOnly-Session-Cookies, CSRF-Token für alle schreibenden Sitzungs-Requests
- API-Keys nur als HMAC-Hash gespeichert, Prefix-Lookup, Scopes, Ablauf, Rate-Limit
- Upload-Prüfung: Endungs-Allowlist + Magic Bytes, Größen-/Anzahl-Limits, Quota
- Pfadnormalisierung gegen Path Traversal; führende `.`/`_` reserviert
- Keine Ausführung hochgeladener Dateien; gefährliche Formate nur als Download/Sandbox
- nginx blockt Methoden außer GET/HEAD/OPTIONS auf dem Origin
- Private Dateien nutzen `auth_request` gegen das Backend; signierte URLs mit Ablauf
- Container: read-only FS, `no-new-privileges`, Backend mit `cap_drop: ALL`, keine DB-/Backend-Ports nach außen
- SQL ausschließlich parametrisiert; Beispieldaten existieren nicht

Details und Bedrohungsmodell: [docs/SECURITY.md](docs/SECURITY.md).

---

## Betrieb

```bash
# Status / Logs
docker compose ps
docker compose logs -f backend cdn

# Backup (DB + Dateien, exkl. Logs)
./scripts/backup.sh

# Restore
./scripts/restore.sh backups/2026-01-12-030000

# Update (Backup, Build, Rolling Restart)
./scripts/update.sh
```

Weitere Themen (Healthchecks, Zertifikate, Skalierung, Troubleshooting): [docs/OPERATIONS.md](docs/OPERATIONS.md).

---

## Entwicklung und Tests

```bash
# Backend
cd backend
npm install
npm run typecheck
npm test
DATABASE_URL=... STORAGE_ROOT=/tmp/cdn APP_SECRET=... npm run dev

# Frontend (Vite proxied /api nach localhost:3000)
cd frontend
npm install
npm run dev

# End-to-End gegen laufenden Stack
python3 tests/integration.py
```

Der Integrationstest prüft 66 Punkte: Login/CSRF, Ordner, Upload, MIME-Validierung, Konflikte, öffentliche und private Auslieferung, signierte URLs, API-Keys, Scopes, Rate-Limits, Rename/Move/Purge, per-File-TTL, Hotlink, CORS, Rollen, Audit und Cleanup.

---

## Origin vs. Edge – transparent

**Lokal umgesetzt:** Origin-Caching-Header, ETag/Last-Modified, Gzip/Brotli, HTTP/2 + HTTP/3, Range, AVIF/WebP, signed URLs, CORS, Hotlink-Schutz, TLS, Rate-Limits, Statistik aus Access-Logs.

**Für ein verteiltes CDN zusätzlich nötig:** Anycast/DNS-Steuerung, mehrere Edge-Standorte, Replikation, zentrale Purge-API über Regionen, Lastverteilung, netzwerkweite DDoS-Mitigation, globale Observability. Die vorliegende Installation ist ein **einzelner, leistungsfähiger Origin**; sie kann mehrfach hinter DNS/Anycast betrieben werden, ersetzt aber keine globale Edge-Plattform. Cache-Purge wirkt am Origin (Varianten, ETag, Last-Modified); Browser-Caches lassen sich nur über TTL oder URL-Wechsel invalidieren.

---

## Projektstruktur

```
backend/            Fastify-API, Migrationen, Statistik-Ingest, nginx-Config-Generator
cdn/                nginx-Origin, Brotli-Build, Runtime-Reload, TLS-Bootstrap, Fehlerseiten
frontend/           React-Dashboard, Designsystem, Setup-Wizard, i18n, Charts
frontend/src/locales/  Übersetzungen (de, fr, es, ja)
tests/              End-to-End-Test
scripts/            install, backup, restore, update
docs/               Architektur, API, Security, Operations, Translations
.github/            CI, Release-Workflow, Dependabot, Issue-/PR-Templates
docker-compose.yml  Stack-Definition
.env.example        dokumentierte Konfiguration
CONTRIBUTING.md     Entwicklungs- und Übersetzungs-Workflow
CODE_OF_CONDUCT.md  Community-Richtlinien
SECURITY.md         Meldeweg für Schwachstellen
CHANGELOG.md        Versionshistorie
Makefile            Kurzbefehle (install, test, backup, locales)
```

## Open Source und Mitmachen

Das Projekt ist unter der MIT-Lizenz veröffentlicht. Beiträge sind willkommen:

- Bugreports mit reproduzierbaren Schritten (ohne Secrets)
- Features für Self-Hosting, Sicherheit und Bedienbarkeit
- Übersetzungen und Dokumentation
- Pull Requests mit Tests und Screenshots

Bitte `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` und `SECURITY.md` beachten. Sicherheitslücken nicht öffentlich melden. CI prüft Backend-Typen/Tests, Frontend-Build, Übersetzungs-Parität und die komplette Docker-Integration (66 Checks). Releases können über den GHCR-Workflow als Container-Images veröffentlicht werden.

Beim Forken: `SOURCE_URL` in `.env` auf das eigene Repository setzen und in `.github/ISSUE_TEMPLATE/config.yml` die Platzhalter `OWNER/REPO` ersetzen. Die öffentliche Statusseite liegt unter `/status`.

```bash
git init -b main
git add .
git commit -m "initial commit"
```

## Lizenz

MIT – siehe [LICENSE](LICENSE). Nutzung auf eigene Verantwortung; vor Produktivbetrieb Backup-, TLS- und Monitoring-Konzept prüfen.
