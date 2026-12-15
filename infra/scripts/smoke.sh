#!/bin/sh
# Compose smoke: health through Caddy is green, Postgres is not reachable from the host,
# auth is wired (keys loaded, tables migrated): data routes need a token, unknown logins get 401,
# auth request bodies over 64KB and ingest bodies over 1MB are refused, and the worker runs a job.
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
  --data '{"email":"smoke-test@example.invalid","password":"not-a-real-password"}' "$BASE/auth/login")"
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

# Ingest takes a device token only, and at most 1MB.
code="$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data '{}' "$BASE/ingest/sms")"
[ "$code" = "401" ] || { rm -f "$BIG"; echo "FAIL: ingest without a device token gave $code, want 401"; exit 1; }
head -c 1100000 /dev/zero | tr '\0' 'a' > "$BIG"
code="$(curl -ks -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' \
  --data-binary "@$BIG" "$BASE/ingest/sms")"
rm -f "$BIG"
[ "$code" = "413" ] || { echo "FAIL: 1.1MB ingest body gave $code, want 413"; exit 1; }

# The worker has the agents and runs a job: an ingest job for an event that does not exist
# does nothing and succeeds.
$COMPOSE exec -T worker python -c '
import asyncio, uuid
from arthashastra.agents.app import app
from arthashastra.agents.ingest import ingest

async def main():
    async with app.open_async():
        job_id = await ingest.defer_async(raw_event_id=str(uuid.uuid4()))
        for _ in range(60):
            status = (await app.job_manager.get_job_status_async(job_id)).value
            if status in ("succeeded", "failed"):
                break
            await asyncio.sleep(0.5)
    assert status == "succeeded", f"job {job_id} is {status}"

asyncio.run(main())
' || { echo "FAIL: the worker did not run an ingest job"; exit 1; }

echo "smoke ok: $body"
