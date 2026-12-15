#!/bin/sh
# Build and start Arthashastra on the VPS behind the host reverse proxy (ADR 006).
# Run from the repo root on the VPS:  sh infra/vps/deploy.sh
# Safe to re-run: pulls nothing by itself, rebuilds the image, migrations are idempotent.
set -eu
cd "$(dirname "$0")/../.."
ENV_FILE=infra/vps/vps.env
[ -f "$ENV_FILE" ] || { echo "FAIL: $ENV_FILE missing. cp infra/vps/vps.env.example $ENV_FILE and edit"; exit 1; }
for s in db_password master_key hmac_key jwt_key age_recipient; do
  [ -s "secrets/$s" ] || { echo "FAIL: secrets/$s missing. See docs/DEPLOY-VPS.md step 3"; exit 1; }
done
# shellcheck disable=SC1090
. "./$ENV_FILE"
PORT="${PROXIED_PORT:-8088}"
COMPOSE="docker compose --env-file $ENV_FILE -f infra/docker-compose.yml -f infra/docker-compose.vps.yml"

$COMPOSE up -d --build --wait api worker db web caddy backup

i=0
until body="$(curl -sf -H "Host: ${APP_DOMAIN}" "http://127.0.0.1:${PORT}/api/v1/health")"; do
  i=$((i+1)); [ $i -ge 30 ] && { echo "FAIL: health on 127.0.0.1:${PORT} not ok"; $COMPOSE ps; exit 1; }
  sleep 2
done
echo "$body" | grep -q '"status":"ok"' || { echo "FAIL: bad health body $body"; exit 1; }
echo "local ok: $body"
if curl -sf "https://${APP_DOMAIN}/api/v1/health" >/dev/null 2>&1; then
  echo "public ok: https://${APP_DOMAIN}"
else
  echo "NOTE: https://${APP_DOMAIN} not answering yet (DNS, host proxy or certificate step pending)"
fi
