#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

ARCHIVE="${1:-}"
CONFIRM="${2:-}"
if [ -z "$ARCHIVE" ]; then
  echo "Verwendung: scripts/restore.sh backups/<timestamp> [--yes]" >&2
  exit 1
fi
if [ ! -d "$ARCHIVE" ]; then
  echo "Fehler: Backup-Verzeichnis $ARCHIVE existiert nicht." >&2
  exit 1
fi
ARCHIVE="$(cd "$ARCHIVE" && pwd)"
if [ ! -f "$ARCHIVE/database.sql.gz" ] || [ ! -f "$ARCHIVE/cdn-data.tar.gz" ]; then
  echo "Fehler: $ARCHIVE enthält nicht die erwarteten Backup-Dateien." >&2
  exit 1
fi
if [ "$CONFIRM" != "--yes" ] && [ "${FORCE:-0}" != "1" ]; then
  echo "WARNUNG: Dies überschreibt Datenbank und alle CDN-Dateien."
  read -r -p "Zum Fortfahren \"restore\" eingeben: " answer
  [ "$answer" = "restore" ] || { echo "Abgebrochen."; exit 1; }
fi

if [ ! -f .env ]; then
  echo "Fehler: .env fehlt." >&2
  exit 1
fi
set -a
# shellcheck disable=SC1091
. ./.env
set +a

PROJECT="${COMPOSE_PROJECT_NAME:-vaultline-cdn}"

echo "[restore] Container werden gestoppt …"
docker compose stop backend frontend cdn >/dev/null 2>&1 || true

echo "[restore] Datenbank wird wiederhergestellt …"
gunzip -c "$ARCHIVE/database.sql.gz" | docker compose exec -T db psql \
  -U "${POSTGRES_USER:-cdn}" \
  -d "${POSTGRES_DB:-cdn}" \
  -v ON_ERROR_STOP=1 >/dev/null

echo "[restore] Storage wird wiederhergestellt …"
docker run --rm \
  -v "${PROJECT}_cdn_data:/data" \
  -v "$ARCHIVE:/backup:ro" \
  alpine:3.21 \
  sh -c 'rm -rf /data/files /data/private /data/thumbs /data/config /data/certs && tar xzf /backup/cdn-data.tar.gz -C /data && mkdir -p /data/tmp /data/logs && chown 1000:1000 /data /data/files /data/private /data/thumbs /data/config /data/logs && chmod 755 /data /data/files /data/private /data/thumbs'

echo "[restore] Container werden gestartet …"
docker compose up -d

for _ in $(seq 1 30); do
  if docker compose ps backend --format '{{.Status}}' | grep -q 'healthy'; then
    echo "[restore] fertig – Backend ist healthy."
    exit 0
  fi
  sleep 2
done

echo "[restore] Warnung: Backend meldet noch nicht healthy. Logs: docker compose logs backend" >&2
exit 1
