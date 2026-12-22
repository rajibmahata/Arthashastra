#!/bin/sh
# Build and start Arthashastra on the VPS behind the host reverse proxy (ADR 006).
# Run from the repo root on the VPS:  sh infra/vps/deploy.sh
# Safe to re-run: pulls nothing by itself, rebuilds the web app and the image, migrations are idempotent.
# WEB_BUILD=0 in vps.env skips the web build and serves whatever WEB_ROOT points at.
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
sh infra/vps/check.sh pre || { echo "FAIL: fix the items above, then run this again"; exit 1; }
COMPOSE="docker compose --env-file $ENV_FILE -f infra/docker-compose.yml -f infra/docker-compose.vps.yml"
# The stack network has no internet. With SMTP configured the API needs one outbound network to reach the mail server.
[ -n "${SMTP_HOST:-}" ] && COMPOSE="$COMPOSE -f infra/docker-compose.mail.yml"

# Web app: Expo web export built in a throwaway Node container (no Node needed on the host).
# Built into apps/client/dist-web first; infra/web-dist is only replaced after a good build, and in place
# (same directory), because the web container bind-mounts it. infra/web-dist/downloads (APK) is kept.
if [ "${WEB_BUILD:-1}" = "1" ]; then
  echo "building web app"
  # The build runs code from npm packages. It must not see the server keys or the SMTP password, and must not
  # change the scripts, the compose files or the git hooks that this server runs later.
  docker run --rm -v "$PWD":/repo -w /repo \
    -v "$PWD/.git":/repo/.git:ro -v "$PWD/infra":/repo/infra:ro \
    -v /dev/null:/repo/infra/vps/vps.env:ro --tmpfs /repo/secrets \
    -v arthashastra-npm-cache:/root/.npm \
    -e EXPO_NO_TELEMETRY=1 -e CI=1 \
    -e EXPO_PUBLIC_ADMIN_PUBLIC_KEY="${EXPO_PUBLIC_ADMIN_PUBLIC_KEY:-}" \
    node:22 sh -c "npm ci --no-audit --no-fund && cd apps/client && rm -rf dist-web && npm run export:web"
  [ -s apps/client/dist-web/index.html ] || { echo "FAIL: web build produced no index.html"; exit 1; }
  mkdir -p infra/web-dist
  find infra/web-dist -mindepth 1 -maxdepth 1 ! -name downloads -exec rm -rf {} +
  cp -a apps/client/dist-web/. infra/web-dist/
  if [ -d infra/web/downloads ]; then mkdir -p infra/web-dist/downloads && cp -a infra/web/downloads/. infra/web-dist/downloads/; fi
  WEB_ROOT=./web-dist
  export WEB_ROOT
  [ -n "${EXPO_PUBLIC_ADMIN_PUBLIC_KEY:-}" ] || echo "NOTE: EXPO_PUBLIC_ADMIN_PUBLIC_KEY is empty, admin recovery at signup is off"
fi

# Always start web fresh: if infra/web-dist was ever deleted and re-created (instead of replaced in place),
# a running container keeps serving the old, empty directory and fails its health check. It only serves static files.
# caddy too: its Caddyfile is mounted as one file, git pull replaces that file, and a container that keeps running
# still sees the old one. That is how the live site missed the API no-store and CSP headers until 2026-12-22.
$COMPOSE rm -sf web caddy >/dev/null 2>&1 || true
$COMPOSE up -d --build --wait --remove-orphans || {
  echo "FAIL: a service did not become healthy. Details:"
  sh infra/vps/check.sh why
  exit 1
}

i=0
until body="$(curl -sf -H "Host: ${APP_DOMAIN}" "http://127.0.0.1:${PORT}/api/v1/health")"; do
  i=$((i+1)); [ $i -ge 30 ] && { echo "FAIL: health on 127.0.0.1:${PORT} not ok"; $COMPOSE ps; exit 1; }
  sleep 2
done
echo "$body" | grep -q '"status":"ok"' || { echo "FAIL: bad health body $body"; exit 1; }
echo "local ok: $body"
sh infra/vps/check.sh post
