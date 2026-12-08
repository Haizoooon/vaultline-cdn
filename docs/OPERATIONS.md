# Betrieb

## Erstinstallation

```bash
cp .env.example .env
# Secrets setzen: POSTGRES_PASSWORD, APP_SECRET (>=32 Zeichen), ADMIN_*
docker compose up -d --build
docker compose ps
```

oder `./scripts/install.sh` (erzeugt Secrets und Admin-Passwort automatisch).

Nach dem Start:

```bash
curl -fsS http://127.0.0.1:8090/api/health
docker compose logs --tail=50 backend cdn
```

## Setup-Wizard und Statusseite

Nach dem ersten Login öffnet sich der Setup-Wizard (Domain, Speicher, Cache, Sicherheit, API). Er lässt sich unter **Einstellungen → System & TLS → Open setup wizard** erneut starten. „Skip for now“ markiert das Setup als erledigt und behält alle aktuellen Werte.

Die öffentliche Statusseite liegt unter `http://<host>:8090/status` bzw. hinter dem Reverse Proxy unter `https://<domain>/status`. Sie benötigt keine Anmeldung und eignet sich für Uptime-Monitoring. Die JSON-Variante ist `GET /api/v1/status`. Es werden keine Datei- oder Benutzerdaten veröffentlicht.

Für externe Monitore genügt:

```bash
curl -fsS https://cdn.example.com/status | jq -r .status
```

## Healthchecks

| Container | Check |
|---|---|
| backend | `GET /api/health` inkl. DB-Ping |
| cdn | `GET /healthz` (nur interne Netze/127.0.0.1) |
| frontend | `GET /healthz` |
| db | `pg_isready` |
| redis | `PING` |

`docker compose ps` zeigt `(healthy)`. Bei `unhealthy` zuerst Logs prüfen.

## Logs

```bash
docker compose logs -f backend
docker compose logs -f cdn
docker logs --tail=200 vaultline-cdn-cdn-1
```

- nginx-Access-Log: `cdn_data/logs/access.log` (JSON), wird bei 200 MB weich rotiert.
- nginx-Error-Log: `cdn_data/logs/error.log`.
- Docker-Logs sind auf `LOG_MAX_SIZE` (Default 10 MB) × `LOG_MAX_FILE` (3) begrenzt.
- Statistik-Ingest liest den Access-Log alle 2 s. Nach einer weichen Rotation können wenige Sekunden fehlen.

## Backup

```bash
./scripts/backup.sh
```

Erzeugt `backups/<timestamp>/`:

- `database.sql.gz` – konsistenter `pg_dump` (Schema + Daten)
- `cdn-data.tar.gz` – Dateien, private Dateien, Thumbnails, Varianten, Runtime-Config, Zertifikate (ohne Logs/tmp)
- `manifest.txt`

Aufbewahrung: `BACKUP_RETENTION_DAYS` (Default 14). Backups enthalten personenbezogene Metadaten und sollten verschlüsselt/offsite gespeichert werden:

```bash
gpg --encrypt --recipient ops@example.com backups/2026-…/database.sql.gz
```

### Restore

```bash
./scripts/restore.sh backups/2026-01-12-030000
```

Stoppt Backend/CDN/Frontend, spielt DB und Volume zurück, startet den Stack und wartet auf Healthy. Vorher **immer** ein aktuelles Backup erstellen. Der Restore ist destruktiv und verlangt eine Bestätigung.

### Volume-Backup ohne Skript

```bash
docker run --rm -v vaultline-cdn_cdn_data:/data:ro -v "$PWD/backup:/backup" alpine \
  tar czf /backup/cdn-data.tar.gz -C /data files private thumbs config certs
```

## Update

```bash
./scripts/update.sh            # Backup + git pull + build + up
./scripts/update.sh --no-backup
```

Migrationen laufen beim Backend-Start automatisch (transaktional, idempotent). Vor Updates Backup erstellen. Ein Rollback erfolgt über Image-Tag + Restore.

## Zertifikate

### Self-signed (Default)

Wird beim ersten Start erzeugt (`/data/certs/fullchain.pem`, `privkey.pem`, Marker `.self-signed`). Browser zeigen eine Warnung. Nur für Tests/interne Nutzung.

### Eigene Zertifikate

```bash
# Zertifikate ins Volume kopieren
docker run --rm -v vaultline-cdn_cdn_data:/data -v "$PWD/certs:/certs:ro" alpine \
  sh -c 'cp /certs/fullchain.pem /certs/privkey.pem /data/certs/'
docker compose restart cdn
```

Oder `TLS_CERT_PATH`/`TLS_KEY_PATH` auf gemountete Pfade setzen. Der Entrypoint kopiert sie nach `/data/certs`.

### Let's Encrypt über Reverse-Proxy (empfohlen)

Caddy/Traefik/nginx terminiert 443 und leitet weiter:

- Dashboard: `127.0.0.1:8090`
- CDN: `127.0.0.1:8080`
- HTTP/3 am Proxy, nicht am Origin (oder UDP 8443 durchreichen und `ALT_SVC_PORT=443` setzen)

Danach `.env`:

```
PUBLIC_BASE_URL=https://cdn.example.com
COOKIE_SECURE=true
```

und `docker compose up -d backend frontend` (bzw. `restart`).

ACME-HTTP-01 am Origin: `/.well-known/acme-challenge/` wird aus `cdn_data/certs/acme/` bedient.

## Domain ändern

1. Dashboard → Einstellungen → Allgemein → CDN-Domain.
2. `.env` → `CDN_DOMAIN` anpassen (für Zertifikat/Container-Umgebung).
3. `docker compose up -d --force-recreate cdn backend`.

Der nginx-Server-Name wird zusätzlich live per Reload aktualisiert; das Zertifikat wird nur beim Containerstart erzeugt.

## Skalierung

- **Vertikal:** nginx `worker_processes auto`, `worker_connections 8192`; Backend-Pool 20 Verbindungen. Für mehr API-Last mehrere Backend-Replicas hinter dem Frontend-Proxy (Sessions liegen in PostgreSQL, Rate-Limits in Redis).
- **Horizontal (mehrere Origins):** DNS/Geo-Routing vor mehrere Stacks, gemeinsame oder replizierte Daten. Dateien per rsync/S3 verteilen. Jede Instanz hat eigene API/DB – eine zentrale Steuerung ist nicht enthalten.
- **Statistik:** Bei sehr hohem Traffic Access-Log samplen oder auf Syslog/ClickHouse umstellen; die aktuelle Aggregation ist für kleine/mittlere Origins ausgelegt.
- **Per-File-TTL:** Viele individuelle Overrides vergrößern die nginx-Map. Ab ca. zehntausenden Overrides alternatives Header-Konzept prüfen.

## Fehlerbehebung

| Symptom | Ursache / Lösung |
|---|---|
| `502` im Dashboard | Backend nicht healthy; `docker compose logs backend`. Prüfen: DB erreichbar, `APP_SECRET` gesetzt. |
| `500` beim CDN für private Dateien | Auth-Backend nicht erreichbar (DNS/Netz) oder `nginx -t` nach Reload fehlgeschlagen; `cdn/logs/error.log`. |
| `403` trotz öffentlicher Datei | Hotlink-Schutz aktiv und Referer nicht erlaubt; oder `publicFilesRequireAuth` aktiv; oder Datei privat. |
| Upload `413` | `maxUploadBytes`/Proxy-Limit; Dashboard-nginx erlaubt unbegrenzt, Backend prüft die Einstellung. |
| Upload `400` „Inhalt konnte nicht verifiziert werden“ | Endung passt nicht zur Signatur oder Format ohne Magic Bytes; Datei prüfen oder Endung anpassen. |
| `429` beim Login | Login-Rate-Limit pro IP; 5 Minuten warten oder Limit in den Einstellungen erhöhen (DB/Redis-Zähler). |
| Änderungen an Cache-TTL wirken nicht | nginx-Reload prüfen: `docker compose logs cdn \| grep reload`; Marker/`ttl.map` ansehen. |
| HTTP/3 funktioniert nicht | UDP-Port nicht gemappt/geblockt, TLS erforderlich, `Alt-Svc`-Port prüfen; `curl --http3 -k https://host:8443/…`. |
| Speicher voll | Quota erhöhen oder Dateien löschen; `docker system df`, Volume prüfen. |
| Backend startet mit „EACCES /data/config“ | Volume-Ownership defekt; `docker compose up -d permissions` und Container neu starten. |

### Nützliche Diagnosebefehle

```bash
docker compose exec cdn nginx -t
docker compose exec cdn cat /data/config/cache-headers.conf
docker compose exec db psql -U cdn -d cdn -c "select count(*) from files;"
docker compose exec redis redis-cli info stats
docker stats --no-stream
```

## Monitoring

Minimal:

```bash
*/5 * * * * curl -fsS http://127.0.0.1:8090/api/health >/dev/null || echo "cdn down" | mail -s alert ops@example.com
```

Für Prometheus existiert kein Exporter; `/api/health` und Docker-Healthchecks sind die Integrationspunkte. nginx `stub_status` ist bewusst nicht öffentlich aktiviert.

## Rechtliches / Datenschutz

Access-Logs enthalten IP-Adressen, User-Agents und Referer. Aufbewahrung und Löschung sind Betreiberpflicht (DSGVO). Die Statistik-Aggregate sind stunden-/tagesbasiert; Rohlogs werden nur bis zur nächsten Rotation/Ingest vorgehalten. Backups entsprechend schützen und löschen.
