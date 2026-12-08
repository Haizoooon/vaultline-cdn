#!/bin/sh
set -eu

DATA_DIR="${STORAGE_ROOT:-/data}"
CONFIG_DIR="$DATA_DIR/config"
LOG_DIR="$DATA_DIR/logs"
CERT_DIR="$DATA_DIR/certs"
DOMAIN="${CDN_DOMAIN:-cdn.example.com}"
TLS_CERT_PATH="${TLS_CERT_PATH:-$CERT_DIR/fullchain.pem}"
TLS_KEY_PATH="${TLS_KEY_PATH:-$CERT_DIR/privkey.pem}"

mkdir -p "$CONFIG_DIR" "$LOG_DIR" "$CERT_DIR" "$DATA_DIR/files" "$DATA_DIR/private" \
         "$DATA_DIR/thumbs" "$DATA_DIR/tmp"
mkdir -p /run /var/cache/nginx

# Nginx workers need read access to the storage tree (created by the backend).
chmod 755 "$DATA_DIR" "$DATA_DIR/files" "$DATA_DIR/private" "$DATA_DIR/thumbs" 2>/dev/null || true

# ── Certificates ────────────────────────────────────────────────────────────
# If custom certificates are mounted somewhere else, copy them into place so
# the static nginx config always reads /data/certs/*.
if [ -f "$TLS_CERT_PATH" ] && [ -f "$TLS_KEY_PATH" ] && { [ "$TLS_CERT_PATH" != "$CERT_DIR/fullchain.pem" ] || [ "$TLS_KEY_PATH" != "$CERT_DIR/privkey.pem" ]; }; then
  cp "$TLS_CERT_PATH" "$CERT_DIR/fullchain.pem"
  cp "$TLS_KEY_PATH" "$CERT_DIR/privkey.pem"
fi

if [ ! -s "$CERT_DIR/fullchain.pem" ] || [ ! -s "$CERT_DIR/privkey.pem" ]; then
  echo "[cdn] generating self-signed certificate for ${DOMAIN}"
  SAN_DOMAIN="$(echo "$DOMAIN" | sed -E 's#^https?://##; s#/.*$##; s#:[0-9]+$##')"
  openssl req -x509 -nodes -newkey rsa:2048 -sha256 -days 825 \
    -subj "/CN=${SAN_DOMAIN}" \
    -addext "subjectAltName=DNS:${SAN_DOMAIN},DNS:localhost,IP:127.0.0.1" \
    -keyout "$CERT_DIR/privkey.pem" -out "$CERT_DIR/fullchain.pem" >/dev/null 2>&1
  chmod 600 "$CERT_DIR/privkey.pem"
  chmod 644 "$CERT_DIR/fullchain.pem"
  touch "$CERT_DIR/.self-signed"
fi

if [ -s "$CERT_DIR/fullchain.pem" ]; then
  ISSUER="$(openssl x509 -in "$CERT_DIR/fullchain.pem" -noout -issuer 2>/dev/null || true)"
  SUBJECT="$(openssl x509 -in "$CERT_DIR/fullchain.pem" -noout -subject 2>/dev/null || true)"
  if [ -n "$ISSUER" ] && [ "${ISSUER#issuer=}" != "${SUBJECT#subject=}" ]; then
    rm -f "$CERT_DIR/.self-signed"
  else
    touch "$CERT_DIR/.self-signed"
  fi
fi

# ── Runtime config defaults (backend overwrites these through the volume) ───
if [ ! -f "$CONFIG_DIR/maps.conf" ]; then
  cat > "$CONFIG_DIR/maps.conf" <<EOF
map \$http_referer \$cdn_hotlink_blocked { default 0; }
map \$http_origin \$cdn_cors_origin { default ""; }
map \$http_accept \$cdn_variant_ext {
  default "-";
  "~*image/avif" ".avif";
  "~*image/webp" ".webp";
}
map \$uri \$cdn_ttl_override { default ""; include $CONFIG_DIR/ttl.map; }
map \$uri \$cdn_force_download {
  default 0;
  "~*\\.(?:html?|xhtml|swf|xsl|xslt)\$" 1;
}
map \$uri \$cdn_svg_csp {
  default "";
  "~*\\.svg\$" "default-src 'none'; style-src 'unsafe-inline'; sandbox";
}
map \$cdn_force_download \$cdn_disposition { default ""; "1" "attachment"; }
EOF
fi

[ -f "$CONFIG_DIR/ttl.map" ] || echo "# no per-file overrides" > "$CONFIG_DIR/ttl.map"
[ -f "$CONFIG_DIR/cache-headers.conf" ] || echo 'add_header Cache-Control "public, max-age=3600" always;' > "$CONFIG_DIR/cache-headers.conf"
[ -f "$CONFIG_DIR/server-name.conf" ] || echo 'server_name _;' > "$CONFIG_DIR/server-name.conf"
[ -f "$CONFIG_DIR/public-auth.conf" ] || echo '# publicFilesRequireAuth is disabled' > "$CONFIG_DIR/public-auth.conf"
printf "add_header Alt-Svc 'h3=\":%s\"; ma=86400' always;\n" "${ALT_SVC_PORT:-8443}" > "$CONFIG_DIR/alt-svc.conf"
chown 1000:1000 "$CONFIG_DIR/alt-svc.conf" 2>/dev/null || true
touch "$CONFIG_DIR/.reload"
chown 1000:1000 "$CONFIG_DIR/.reload" 2>/dev/null || true

echo "[cdn] validating nginx configuration"
nginx -t

echo "[cdn] starting nginx"
nginx -g "daemon off;" &
NGINX_PID=$!

LAST_RELOAD="$(cat "$CONFIG_DIR/.reload" 2>/dev/null || echo 0)"

(
  while sleep 2; do
    CURRENT="$(cat "$CONFIG_DIR/.reload" 2>/dev/null || echo 0)"
    if [ "$CURRENT" != "$LAST_RELOAD" ]; then
      if nginx -t >/dev/null 2>>"$LOG_DIR/error.log"; then
        nginx -s reload && echo "[cdn] configuration reloaded"
      else
        echo "[cdn] reload rejected, configuration test failed" >> "$LOG_DIR/error.log"
      fi
      LAST_RELOAD="$CURRENT"
    fi

    # Soft log rotation: copy + truncate keeps nginx's file descriptor valid and
    # the stats ingester detects the truncation. Only runs at 200 MB.
    if [ -f "$LOG_DIR/access.log" ]; then
      SIZE="$(stat -c %s "$LOG_DIR/access.log" 2>/dev/null || echo 0)"
      if [ "$SIZE" -gt 209715200 ]; then
        cp "$LOG_DIR/access.log" "$LOG_DIR/access.log.1" 2>/dev/null || true
        : > "$LOG_DIR/access.log"
      fi
    fi
  done
) &
WATCHER_PID=$!

term() {
  kill "$WATCHER_PID" 2>/dev/null || true
  nginx -s quit 2>/dev/null || true
  wait "$NGINX_PID" 2>/dev/null || true
  exit 0
}
trap term INT TERM

wait "$NGINX_PID"
