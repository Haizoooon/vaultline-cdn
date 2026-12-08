#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ ! -f .env ]; then
  echo "Fehler: .env fehlt. Kopiere .env.example nach .env und passe die Werte an." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
. ./.env
set +a

PROJECT="${COMPOSE_PROJECT_NAME:-vaultline-cdn}"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_ROOT="${BACKUP_DIR:-$ROOT/backups}"
DEST="$BACKUP_ROOT/$STAMP"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

mkdir -p "$DEST"
chmod 700 "$DEST"

echo "[backup] Datenbank wird gesichert …"
docker compose exec -T db pg_dump \
  -U "${POSTGRES_USER:-cdn}" \
  -d "${POSTGRES_DB:-cdn}" \
  --clean --if-exists --no-owner \
  | gzip -9 > "$DEST/database.sql.gz"

echo "[backup] Storage-Volume wird gesichert …"
docker run --rm \
  -v "${PROJECT}_cdn_data:/data:ro" \
  -v "$DEST:/backup" \
  alpine:3.21 \
  sh -c 'tar czf /backup/cdn-data.tar.gz -C /data --exclude=logs --exclude=tmp files private thumbs config certs'

cat > "$DEST/manifest.txt" <<EOF
Vaultline CDN backup
created_at=$(date -Iseconds)
compose_project=$PROJECT
database=${POSTGRES_DB:-cdn}
database_user=${POSTGRES_USER:-cdn}
cdn_domain=${CDN_DOMAIN:-unknown}
contents=database.sql.gz, cdn-data.tar.gz
EOF

chmod 600 "$DEST"/* 2>/dev/null || true

if [ "$RETENTION_DAYS" -gt 0 ]; then
  find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime "+$RETENTION_DAYS" -print -exec rm -rf {} \; 2>/dev/null || true
fi

SIZE="$(du -sh "$DEST" | awk '{print $1}')"
echo "[backup] fertig: $DEST ($SIZE)"
echo "[backup] Wiederherstellung: scripts/restore.sh $DEST"
