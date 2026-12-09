#!/bin/sh
# Compose smoke: health through Caddy is green, Postgres is not reachable from the host.
set -eu
URL="${SMOKE_URL:-https://localhost:8443/api/v1/health}"
COMPOSE="docker compose -f infra/docker-compose.yml -f infra/docker-compose.dev.yml"
i=0
until body="$(curl -ksf "$URL")"; do
  i=$((i+1)); [ $i -ge 30 ] && { echo "FAIL: $URL not healthy"; exit 1; }
  sleep 2
done
echo "$body" | grep -q '"status":"ok"' || { echo "FAIL: bad body $body"; exit 1; }
DB_ID="$($COMPOSE ps -q db)"
PORTS="$(docker inspect "$DB_ID" --format '{{json .NetworkSettings.Ports}}')"
case "$PORTS" in *HostPort*) echo "FAIL: postgres is published: $PORTS"; exit 1 ;; esac
echo "smoke ok: $body"
