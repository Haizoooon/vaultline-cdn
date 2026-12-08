# Architektur

## Überblick

Vaultline CDN besteht aus fünf Containern plus einem einmaligen Permission-Setup. Der öffentliche Datenpfad läuft **nicht** durch das Backend: nginx liest Dateien direkt aus dem Volume. Nur private Objekte lösen einen internen Auth-Subrequest aus.

| Container | Image | Aufgabe | Ports |
|---|---|---|---|
| `cdn` | nginx 1.27 + Brotli | statische Auslieferung, Auth-Subrequest, TLS, H2/H3 | 8080, 8443/tcp+udp |
| `backend` | Node 22 / Fastify 5 | REST-API, Dateiverwaltung, Statistik-Ingest, Config-Generator | 3000 intern |
| `frontend` | nginx + gebaute SPA | Dashboard, `/api`-Proxy | 8080 intern |
| `db` | PostgreSQL 16 | Metadaten, Sessions, Keys, Statistik-Aggregate | 5432 intern |
| `redis` | Redis 7 | Rate-Limits (Fallback: In-Memory) | 6379 intern |
| `permissions` | Alpine | setzt Volume-Owner (UID 1000), beendet sich | – |

## Onboarding, Status & i18n

- **Setup-Wizard:** `general.setupCompleted` (Default `false`) gate't den ersten Login für Admins nach `/setup`. Der Wizard schreibt dieselben Settings-Gruppen wie das Dashboard und lässt sich unter Einstellungen → System & TLS erneut öffnen.
- **Öffentliche Statusseite:** `/status` (SPA) und `GET /api/v1/status` liefern nur Status, Version, Uptime, Domain, TLS-Modus und API-Status. Keine Benutzer-, Datei- oder Traffic-Daten.
- **i18n:** Die Frontend-Quellsprache ist Englisch. Natürliche Keys (`t("Files")`) werden in `frontend/src/locales/{de,fr,es,ja}.json` übersetzt; fehlende Keys fallen auf Englisch zurück. Zahlen, Datumswerte und Relative-Time nutzen `Intl` mit der aktiven Locale.
- **Open-Source-Metadaten:** `SOURCE_URL` verlinkt das Repository in Sidebar, Statusseite und Support-Kontext; `APP_VERSION` wird in Health-, Site-, Status- und Settings-Antworten reportet.

## Request-Flows

### Öffentliche Datei

1. Client → `cdn:8080` oder `:8443` (HTTP/2 oder HTTP/3).
2. nginx prüft Methode (nur GET/HEAD/OPTIONS), Hotlink-Map und optional `publicFilesRequireAuth`.
3. `try_files /_variants$uri$cdn_variant_ext $uri @private`:
   - existiert eine passende AVIF/WebP-Variante, wird sie ausgeliefert,
   - sonst das Original,
   - sonst die private Variante mit Auth.
4. nginx liefert direkt aus `/data/files`, inkl. ETag, Last-Modified, Range, gzip/Brotli.
5. Zugriff landet im JSON-Access-Log; das Backend aggregiert ihn asynchron.

### Private Datei

1. `try_files` findet weder Variante noch Original im Public-Tree → `@private`.
2. `auth_request /_auth` ruft intern `http://backend:3000/internal/authorize` auf.
3. Das Backend prüft in dieser Reihenfolge:
   - signierte URL (`exp`, HMAC-SHA256 über Pfad + Ablauf),
   - API-Key mit `files:read` (Header wird durchgereicht),
   - gültige Dashboard-Session,
   - globales `publicFilesRequireAuth`.
4. `204` → nginx liefert aus `/data/private`; `403` → gebrandete Fehlerseite.
5. nginx cached Entscheidungen nicht; Änderungen an Sichtbarkeit wirken sofort.

### Upload

1. Dashboard → `frontend` nginx → `backend` (Streaming, `proxy_request_buffering off`).
2. Fastify schreibt den Multipart-Stream in `/data/tmp`, zählt Bytes und berechnet SHA-256.
3. Nach dem Stream:
   - Endungs-Allowlist (Einstellungen),
   - Magic-Byte-Prüfung (`file-type`), Ablehnung von Ausführbarem und getarnten Inhalten,
   - Quota (Benutzer + global), Kollisionsprüfung,
   - atomarer Rename in den Zielbaum, DB-Insert,
   - Bildverarbeitung (Thumbnail, AVIF/WebP) und DB-Update.
4. Die Antwort enthält Dateimetadaten und die öffentliche bzw. signierte URL.

### Löschen, Verschieben, Umbenennen

Dateioperationen bewegen zuerst die physische Datei (atomar innerhalb des Volumes) und aktualisieren dann die DB. Bei Fehlern wird zurückgerollt. Ordneroperationen verschieben die komplette Verzeichnisstruktur in Public-, Private- und Thumbnail-Tree und aktualisieren alle Pfade per Präfix-Update in einer Transaktion. Der nginx-Config-Generator wird anschließend neu synchronisiert.

### Cache-Purge

Der Origin cached keine Dateiantworten. Purge bedeutet hier:

- Löschen der generierten AVIF/WebP-Varianten und des Thumbnails,
- Neuerzeugung der Varianten,
- Aktualisierung von `Last-Modified` (Datei-`utimes`) und DB-`updated_at`.

Damit ändern sich ETag/Last-Modified, Clients revalidieren. Bereits in Browser-Caches liegende Kopien verfallen erst mit ihrer TTL – das ist ohne Edge-Kontrolle technisch unvermeidbar.

## Datenbank

Migrationen liegen in `backend/src/db/migrations` und werden beim Start transaktional angewendet.

| Tabelle | Zweck |
|---|---|
| `users` | Konten, Rollen, Quota, Passwort-Hash |
| `sessions` | gehashte Session-Tokens, CSRF-Token, Ablauf |
| `folders` | globaler Ordnerbaum (Pfad eindeutig, `parent_id` cascade) |
| `files` | Metadaten, Pfad, MIME, Größe, Checksum, Sichtbarkeit, TTL |
| `api_keys` | Prefix, HMAC-Hash, Scopes, Ablauf, Rate-Limit |
| `settings` | `jsonb` je Gruppe (general/storage/cdn/api/security) |
| `audit_logs` | revisionsfestes Protokoll |
| `traffic_hourly` | stündliche Requests/Bytes/Statusklassen |
| `file_daily` | Requests/Bytes pro Datei und Tag (bleibt nach Löschung) |
| `ingest_state` | Offset/Inode des zuletzt gelesenen Access-Logs |

Dateipfade sind global eindeutig. Das Dashboard ist damit ein gemeinsamer Team-Namespace pro Domain – keine mehrdeutigen URLs durch Benutzerordner.

## Statistik-Pipeline

1. nginx schreibt eine JSON-Zeile pro Request (`escape=json`).
2. Backend-Ingest läuft alle 2 Sekunden, liest nur neue Bytes ab dem gespeicherten Offset.
3. Zeilen werden geparst, nach Stunde und Datei/Tag aggregiert und per `jsonb_to_recordset` upserted.
4. Log-Truncation wird am verkleinerten Datei-Offset erkannt; Inode-Wechsel setzt den Offset zurück.
5. `/stats/overview` erzeugt eine lückenlose 24-Stunden-Serie (auch Null-Stunden) und echte Top-5/Uploads.

Keine simulierten Werte: Vor dem ersten Request sind alle Serien 0 und die UI zeigt definierte Empty States.

## Runtime-Konfiguration und Reload

nginx liest bei jedem Request Maps aus `/data/config`:

- `maps.conf` – Hotlink, CORS, Varianten-Suffix, TTL-Map, Content-Disposition, SVG-CSP
- `ttl.map` – Per-File-Overrides
- `cache-headers.conf` – Cache-Control aus Modus + TTL
- `server-name.conf` – konfigurierte Domain
- `public-auth.conf` – optionales `auth_request` für öffentliche Dateien
- `alt-svc.conf` – öffentlicher HTTP/3-Port

Das Backend schreibt diese Dateien atomar (Temp + Rename) in serialisierten Sync-Läufen und aktualisiert `.reload`. Der CDN-Entrypoint vergleicht den Inhalt dieser Markerdatei alle 2 Sekunden, validiert mit `nginx -t` und führt `nginx -s reload` aus. Bei ungültiger Konfiguration bleibt die alte aktiv.

## HTTP/3

Das offizielle nginx:1.27.5-Alpine-Image ist mit `--with-http_v3_module` und QUIC-fähigem OpenSSL gebaut. Konfiguriert sind:

```
listen 8443 ssl;
listen 8443 quic reuseport;
http2 on;
http3 on;
quic_retry on;
```

`Alt-Svc` wird mit dem öffentlichen Host-Port aus `ALT_SVC_PORT` ausgeliefert. HTTP/3 erfordert TLS; über den reinen HTTP-Port wird kein H3 angeboten. Verifiziert mit `curl --http3` gegen den Origin.

## Brotli

Das offizielle Image enthält kein Brotli. Der Build kompiliert `ngx_brotli` als dynamische Module gegen die nginx-Version und bindet die Alpine-`brotli-libs` zur Laufzeit ein. Statische und dynamische Kompression sind aktiv; es werden keine vorkomprimierten `.br`-Dateien benötigt.

## Origin vs. Edge

| Fähigkeit | Dieser Origin | Für verteiltes CDN zusätzlich |
|---|---|---|
| Cache-Header, ETag, Last-Modified | ✅ | – |
| Gzip/Brotli | ✅ | – |
| HTTP/2, HTTP/3 | ✅ (ein Standort) | Anycast, Multi-PoP |
| Range, AVIF/WebP | ✅ | – |
| Signed URLs, Hotlink, CORS | ✅ | – |
| Purge | ✅ lokal (Varianten/ETag) | zentrale Purge-API über alle PoPs |
| Statistik | ✅ aus Origin-Logs | globale Aggregation, Sampling, Traces |
| Replikation | ❌ | rsync/S3/objektbasierte Verteilung |
| DDoS-Schutz | Basismaßnahmen (Limits, Header) | Netzwerk-/Anycast-Mitigation |

Mehrere Instanzen können hinter DNS mit Geo-Routing betrieben werden; jede Instanz hat eigene DB und API. Eine gemeinsame Steuerungsebene wäre ein separates Projekt.

## Grenzen und bewusste Entscheidungen

- Ein gemeinsamer Datei-Namespace pro Installation statt Mandantentrennung – passend für private/Team-CDN.
- Per-File-TTL-Overrides landen in einer nginx-Map; bei sehr vielen Overrides wächst die Runtime-Config. Für zehntausende abweichende TTLs wäre eine Header-Injection über das Backend oder ein Edge-Cache nötig.
- Statistik-Aggregate sind stunden-/tagesbasiert, keine Roh-Request-Speicherung. Das hält die DB klein.
- Log-Rotation erfolgt weich (copy + truncate) bei 200 MB; dadurch können maximal wenige Sekunden ungelesener Zeilen verloren gehen.
- Sessions liegen in PostgreSQL (überleben Backend-Neustarts); Redis ist nur für Rate-Limits zuständig.
