#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SKIP_BACKUP=0
for arg in "$@"; do
  case "$arg" in
    --no-backup) SKIP_BACKUP=1 ;;
    *) echo "Unbekannte Option: $arg" >&2; exit 1 ;;
  esac
done

if [ "$SKIP_BACKUP" -eq 0 ]; then
  ./scripts/backup.sh
fi

if [ -d .git ]; then
  echo "[update] Code aktualisieren …"
  git pull --ff-only
fi

echo "[update] Images neu bauen …"
docker compose build

echo "[update] Stack neu starten …"
docker compose up -d --remove-orphans

echo "[update] Status:"
docker compose ps

echo "[update] Alte Images entfernen …"
docker image prune -f >/dev/null || true
