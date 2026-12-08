# REST-API

Basis: `https://<dashboard-host>/api/v1`  
Content-Type: `application/json` (Uploads: `multipart/form-data`)  
Zeitstempel: ISO-8601 UTC · Größen: Bytes

## Authentifizierung

```http
Authorization: Bearer cdn_<prefix>_<secret>
```

Alternativ `X-API-Key`. API-Keys werden im Dashboard erzeugt; der Klartext wird nur einmal angezeigt. Scopes:

| Scope | Rechte |
|---|---|
| `files:read` | Dateien listen, Metadaten, Download, private Objekte abrufen |
| `files:write` | Upload, Rename, Move, TTL/Sichtbarkeit ändern |
| `files:delete` | Dateien löschen |
| `folders:write` | Ordner erstellen/ändern/löschen |
| `stats:read` | Statistik-Endpunkte |
| `admin` | Benutzer, Einstellungen, alle Keys (nur Admin-Rolle) |

Dashboard-Sessions nutzen Cookies. Schreibende Requests mit Session benötigen `X-CSRF-Token` (Wert aus Cookie `cdn_csrf`).

## Fehlerformat

```json
{
  "error": {
    "code": "conflict",
    "message": "\"logo.png\" existiert bereits.",
    "details": { "path": "images/logo.png", "existingId": "…" }
  }
}
```

Codes: `400 validation_error`, `401 unauthorized`, `403 forbidden`, `404 not_found`, `409 conflict`, `413 too_large`, `429 rate_limited`, `507 quota_exceeded`, `500 internal_error`.

## Rate-Limits

Antwortheader: `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`. Bei Überschreitung `429` + `Retry-After`.

---

## Site, Status & Health

### `GET /site`
Öffentliche Branding-/CDN-Infos (kein Auth): `siteName`, `cdnDomain`, `publicBaseUrl`, `apiEnabled`, `tlsMode`, `setupCompleted`, `sourceUrl`, `version`.

### `GET /status`
Öffentliche Statusseite als JSON (kein Auth, `no-store`): `status`, `version`, `uptimeSeconds`, `startedAt`, `cdnDomain`, `publicBaseUrl`, `apiEnabled`, `tlsMode`, `sourceUrl`, `setupCompleted`. Bewusst nur unkritische Metadaten.

### `GET /api/health`
Außerhalb von `/v1`; DB-Status, Version, Uptime.

---

## Auth (Dashboard-Session)

### `POST /auth/login`
```json
{ "email": "admin@example.com", "password": "…" }
```
Antwort: `{ user, csrfToken, scopes }`, setzt Cookies.

### `POST /auth/logout`
### `GET /auth/me`
### `POST /auth/password`
```json
{ "currentPassword": "…", "newPassword": "…" }
```
Löscht andere Sessions.

---

## Dateien

### `GET /files`
Query:

| Parameter | Beschreibung |
|---|---|
| `folderId` | UUID oder weglassen (= Root) |
| `q` | globale Suche über Name/Pfad |
| `type` | `image`, `video`, `audio`, `document`, `archive`, `font`, `other` |
| `sort` | `name`, `size`, `created_at`, `updated_at` |
| `order` | `asc`, `desc` |
| `limit` | 1–200 (Default 100) |
| `offset` | ≥ 0 |

Antwort:
```json
{
  "folder": { "id": "…", "name": "images", "path": "images" },
  "breadcrumbs": [{ "id": null, "name": "Alle Dateien", "path": "" }],
  "folders": [],
  "files": [{ "id": "…", "name": "logo.png", "path": "images/logo.png", "url": "https://cdn…", "mimeType": "image/png", "size": 184320, "isPublic": true, "cacheTtl": null, "hasThumbnail": true, "createdAt": "…" }],
  "total": 1, "limit": 100, "offset": 0, "search": ""
}
```

### `POST /files` — Upload
`multipart/form-data`

| Feld | Typ | Beschreibung |
|---|---|---|
| `file` | Datei | mehrfach möglich |
| `folderId` | UUID | optional |
| `folderPath` | String | alternativ, z. B. `images/logos` |
| `isPublic` | `true`/`false` | Default aus Einstellungen |
| `cacheTtl` | Integer | 0–31536000 |
| `overwrite` | `true` | bestehende Datei ersetzen |

```bash
curl -X POST "$API/files" \
  -H "Authorization: Bearer $CDN_API_KEY" \
  -F "file=@logo.png" \
  -F "folderPath=images" \
  -F "cacheTtl=86400"
```

Antwort `201`:
```json
{
  "files": [ … ],
  "errors": [{ "name": "bad.png", "code": "invalid_name", "message": "…" }],
  "uploaded": 1
}
```
Teilfehler: erfolgreiche Dateien bleiben bestehen. Sind alle fehlgeschlagen, ist der Status passend (409/413/400/507).

### `GET /files/:id`
### `PATCH /files/:id`
```json
{ "name": "neu.png", "folderId": "…", "isPublic": false, "cacheTtl": 300 }
```
Alle Felder optional; `cacheTtl: null` entfernt den Override.

### `DELETE /files/:id`
### `POST /files/:id/purge`
Invalidiert Varianten/Thumbnail, aktualisiert ETag/Last-Modified.

### `GET /files/:id/download`
Attachment-Download mit Original-MIME.

### `GET /files/:id/preview`
Inline-Streaming mit `Range`-Support (206) für Bilder, Video, Audio, PDF, Text.

### `GET /files/:id/thumbnail`
WebP-Vorschau (nur API/Session, nicht öffentlich).

---

## Ordner

### `GET /folders`
Flache Liste aller Ordner inkl. Pfad.

### `POST /folders`
```json
{ "name": "logos", "parentId": null }
```

### `PATCH /folders/:id`
```json
{ "name": "branding", "parentId": "…" }
```
Ziel darf nicht der Ordner selbst oder ein Nachfahre sein.

### `DELETE /folders/:id?recursive=true`
Ohne `recursive` liefert ein nicht-leerer Ordner `409`.

---

## Statistiken

### `GET /stats/overview`
Liefert Storage, Dateizahl, Traffic gesamt/24 h, lückenlose 24-h-Serie, Top-5-Dateien (7 Tage), letzte Uploads, Verteilung nach Typ und CDN-Konfiguration.

### `GET /stats/traffic?range=24h|7d|30d`
Zeitreihe mit `requests`, `bytes`, `errors`.

### `GET /stats/top?days=7&limit=10`
Meistaufgerufene Dateien im Zeitraum.

---

## Benutzer (nur Admin)

| Methode | Pfad | Zweck |
|---|---|---|
| GET | `/users` | Liste inkl. Verbrauch und Dateizahl |
| POST | `/users` | `{ name, email, password, role, storageQuotaBytes? }` |
| PATCH | `/users/:id` | Name, Rolle, Aktivstatus, Passwort, Quota |
| DELETE | `/users/:id` | Konto löschen (Dateien bleiben, Owner = NULL) |
| GET | `/users/quota` | eigenes/globales Kontingent |

Rollen: `admin`, `editor`, `viewer`. Letzter aktiver Admin ist geschützt.

---

## API-Keys (Session erforderlich)

### `GET /api-keys?all=true`
`all=true` nur für Admins.

### `POST /api-keys`
```json
{
  "name": "CI Deploy",
  "scopes": ["files:read", "files:write"],
  "expiresInDays": 90,
  "rateLimitPerMin": 300
}
```
Antwort `201`: `{ "key": "cdn_…", "apiKey": { … } }` – Secret nur einmal.

### `PATCH /api-keys/:id`
`{ "name": "…", "rateLimitPerMin": 120 }`

### `DELETE /api-keys/:id`
Widerruf (soft delete, `revoked_at`).

Scopes können nachträglich nicht geändert werden.

---

## Einstellungen (nur Admin)

### `GET /settings`
`{ settings: { general, storage, cdn, api, security }, meta: { version, tls, features, … } }`

### `PATCH /settings`
Teilweise Gruppen-Updates. `general.setupCompleted` steuert den Setup-Wizard. Für die Erstkonfiguration setzt der Wizard diese Gruppe zusammen mit `storage`, `cdn`, `api` und `security`:
```json
{
  "cdn": { "cacheTtl": 7200, "hotlinkProtection": true, "hotlinkAllowlist": ["example.com"] },
  "storage": { "maxUploadBytes": 1073741824 }
}
```
Wird validiert und ohne Container-Neustart auf nginx angewendet.

---

## Audit

### `GET /audit?limit=50&offset=0&action=file.`
Admins sehen alle Einträge, andere nur eigene. `action` fungiert als Präfix-Filter.

---

## CDN-Objekte

- Öffentlich: `GET https://cdn.domain/<pfad>`
- Privat: `GET https://cdn.domain/<pfad>?exp=<unix>&sig=<hmac>` oder `Authorization: Bearer <key>`
- `Accept: image/avif` / `image/webp` liefert erzeugte Varianten, sonst Original.
- `Range: bytes=start-end` → `206` mit `Content-Range`.
- `If-None-Match: "<etag>"` → `304`.
- `HEAD` wird unterstützt.
- HTML/JS/XSL werden als Attachment ausgeliefert; SVG mit CSP-Sandbox.

### Signierte URL erzeugen

Im Dashboard: Datei → Details → URL kopieren. Die Signatur bindet den Pfad und die Ablaufzeit; TTL aus den Einstellungen. Nach Ablauf `403`.
