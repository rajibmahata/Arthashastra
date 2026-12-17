#!/bin/sh
# Compose smoke: health through Caddy is green, Postgres is not reachable from the host,
# auth is wired (keys loaded, tables migrated): data routes need a token, unknown logins get 401,
# auth request bodies over 64KB and SMS bodies over 2MB are refused, security headers are set.
set -eu
BASE="${SMOKE_BASE:-https://localhost:8443/api/v1}"
URL="${SMOKE_URL:-$BASE/health}"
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

code="$(curl -ks -o /dev/null -w '%{http_code}' "$BASE/me")"
[ "$code" = "401" ] || { echo "FAIL: GET /me without token gave $code, want 401"; exit 1; }

# 503 here would mean the server keys (master_key, hmac_key, jwt_key) were not loaded.
code="$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data '{"email":"smoke-test@example.invalid","auth_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}' "$BASE/auth/login")"
[ "$code" = "401" ] || { echo "FAIL: login with an unknown email gave $code, want 401"; exit 1; }

# Caddy caps /api/v1/auth/* bodies at 64KB; other API routes keep the 20MB cap.
BIG="$(mktemp)"
head -c 100000 /dev/zero | tr '\0' 'a' > "$BIG"
code="$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data-binary "@$BIG" "$BASE/auth/login")"
[ "$code" = "413" ] || { rm -f "$BIG"; echo "FAIL: 100KB auth body gave $code, want 413"; exit 1; }
code="$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data-binary "@$BIG" "$BASE/me")"
[ "$code" = "405" ] || { rm -f "$BIG"; echo "FAIL: 100KB body outside auth gave $code, want 405 from the api"; exit 1; }

# SMS processing needs a signed in user and takes at most 2MB (Caddy; the api also caps 500 messages).
code="$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data '{}' "$BASE/process/sms")"
[ "$code" = "401" ] || { rm -f "$BIG"; echo "FAIL: /process/sms without a token gave $code, want 401"; exit 1; }
head -c 2200000 /dev/zero | tr '\0' 'a' > "$BIG"
code="$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data-binary "@$BIG" "$BASE/process/sms")"
rm -f "$BIG"
[ "$code" = "413" ] || { echo "FAIL: 2.2MB /process/sms body gave $code, want 413"; exit 1; }

# Security headers set by Caddy.
headers="$(curl -ks -D - -o /dev/null "$BASE/health")"
for h in strict-transport-security x-content-type-options x-frame-options referrer-policy; do
  echo "$headers" | tr 'A-Z' 'a-z' | grep -q "^$h:" || { echo "FAIL: missing $h header"; exit 1; }
done

echo "smoke ok: $body"
