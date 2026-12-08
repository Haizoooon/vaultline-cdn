#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker ist nicht installiert. Anleitung: https://docs.docker.com/engine/install/debian/" >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "Das Docker-Compose-Plugin fehlt (docker compose)." >&2
  exit 1
fi

if [ ! -f .env ]; then
  echo "[install] .env wird erzeugt …"
  cp .env.example .env
  APP_SECRET="$(openssl rand -base64 48 | tr -d '\n')"
  POSTGRES_PASSWORD="$(openssl rand -base64 30 | tr -d '/+=\n')"
  ADMIN_PASSWORD="$(openssl rand -base64 24 | tr -d '/+=\n')"
  python3 - "$APP_SECRET" "$POSTGRES_PASSWORD" "$ADMIN_PASSWORD" <<'PY'
import re, sys
app, db, admin = sys.argv[1:4]
text = open('.env', encoding='utf-8').read()
text = re.sub(r'^APP_SECRET=.*$', f'APP_SECRET={app}', text, flags=re.M)
text = re.sub(r'^POSTGRES_PASSWORD=.*$', f'POSTGRES_PASSWORD={db}', text, flags=re.M)
text = re.sub(r'^ADMIN_PASSWORD=.*$', f'ADMIN_PASSWORD={admin}', text, flags=re.M)
open('.env', 'w', encoding='utf-8').write(text)
PY
  chmod 600 .env
  echo
  echo "  Admin-Login:  admin@example.com"
  echo "  Admin-Passwort: $ADMIN_PASSWORD"
  echo
  echo "  Bitte nach dem ersten Login ändern und CDN_DOMAIN in .env anpassen."
  echo
fi

echo "[install] Images werden gebaut (dies kann einige Minuten dauern) …"
docker compose build

echo "[install] Stack wird gestartet …"
docker compose up -d

echo "[install] Warte auf Healthchecks …"
for _ in $(seq 1 45); do
  if docker compose ps backend --format '{{.Status}}' | grep -q 'healthy'; then
    break
  fi
  sleep 2
done

set -a
# shellcheck disable=SC1091
. ./.env
set +a

ADMIN_PORT="${ADMIN_PORT:-8090}"
CDN_HTTP_PORT="${CDN_HTTP_PORT:-8080}"
CDN_HTTPS_PORT="${CDN_HTTPS_PORT:-8443}"

echo
echo "────────────────────────────────────────────────────"
echo " Vaultline CDN ist gestartet"
echo " Dashboard:  http://<server>:${ADMIN_PORT}"
echo " CDN HTTP:   http://<server>:${CDN_HTTP_PORT}"
echo " CDN HTTPS:  https://<server>:${CDN_HTTPS_PORT}  (self-signed)"
echo " Domain:     ${CDN_DOMAIN:-localhost}"
echo "────────────────────────────────────────────────────"
echo " Status:     docker compose ps"
echo " Logs:       docker compose logs -f"
echo " Backup:     scripts/backup.sh"
echo
