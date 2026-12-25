#!/bin/sh
# Checks for a VPS deployment. Run from the repo root.
#   sh infra/vps/check.sh pre     before deploying: env file, secrets, web bundle, SMTP settings
#   sh infra/vps/check.sh post    after deploying: the stack answers like a person would use it
# Prints PASS, WARN or FAIL per check and exits 1 if anything failed. Never prints secret values.
set -u
cd "$(dirname "$0")/../.."
ENV_FILE=infra/vps/vps.env
FAILS=0
pass() { echo "PASS  $1"; }
warn() { echo "WARN  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS+1)); }

[ -f "$ENV_FILE" ] || { echo "FAIL  $ENV_FILE missing (cp infra/vps/vps.env.example $ENV_FILE)"; exit 1; }
# A value with a space or one of $ & ( ) ; | < > " \ * ? # breaks the shell and docker compose unless it is in
# single quotes. Check every line (names only are printed, never values).
BAD="$(grep -vE "^([[:space:]]*|#.*|[A-Za-z_][A-Za-z0-9_]*=([^[:space:]\$&();|<>\`\"'\\\\*?#]*|'[^']*'))\$" "./$ENV_FILE" | cut -d= -f1 | tr '\n' ' ')"
if [ -n "$BAD" ]; then
  fail "$ENV_FILE line(s) for: $BAD need single quotes around the value, for example SMTP_PASSWORD='p@ss word\$1'"
  exit 1
fi
set -a; . "./$ENV_FILE"; set +a
mode="${1:-pre}"
PORT="${PROXIED_PORT:-8088}"
LOCAL="http://127.0.0.1:${PORT}"

pre() {
  [ "${ENVIRONMENT:-}" = "prod" ] && pass "ENVIRONMENT=prod" || fail "ENVIRONMENT must be prod on a server (is '${ENVIRONMENT:-}')"
  [ -n "${APP_DOMAIN:-}" ] && pass "APP_DOMAIN=$APP_DOMAIN" || fail "APP_DOMAIN is empty"
  [ "${RP_ID:-}" = "${APP_DOMAIN:-x}" ] && pass "RP_ID matches APP_DOMAIN" || fail "RP_ID (${RP_ID:-}) must equal APP_DOMAIN (${APP_DOMAIN:-}); passkeys are bound to it"
  case "${RP_ORIGIN:-}" in
    "https://${APP_DOMAIN:-x}") pass "RP_ORIGIN is https://$APP_DOMAIN" ;;
    *) [ "${APP_DOMAIN:-}" = "localhost" ] && warn "RP_ORIGIN is ${RP_ORIGIN:-} (fine for a local test only)" || fail "RP_ORIGIN must be https://${APP_DOMAIN:-} (is '${RP_ORIGIN:-}')" ;;
  esac
  case ",${ALLOWED_ORIGINS:-}," in
    *",${RP_ORIGIN:-x},"*) pass "ALLOWED_ORIGINS lists RP_ORIGIN" ;;
    *) fail "ALLOWED_ORIGINS (${ALLOWED_ORIGINS:-}) must include ${RP_ORIGIN:-}; the browser is refused otherwise" ;;
  esac
  for s in db_password master_key hmac_key jwt_key age_recipient; do
    [ -s "secrets/$s" ] && pass "secrets/$s present" || fail "secrets/$s missing or empty (docs/DEPLOY-VPS.md step 3)"
  done
  if [ "${WEB_BUILD:-1}" = "1" ]; then
    pass "the web app is built by deploy.sh (WEB_BUILD=1)"
    [ -n "${EXPO_PUBLIC_ADMIN_PUBLIC_KEY:-}" ] && pass "EXPO_PUBLIC_ADMIN_PUBLIC_KEY set: it is built into the web app" \
      || warn "EXPO_PUBLIC_ADMIN_PUBLIC_KEY is empty: the Admin can help me recover option will be disabled at signup"
  else
    root="infra/$(echo "${WEB_ROOT:-./web}" | sed 's#^\./##')"
    if [ ! -f "$root/index.html" ]; then
      fail "web app not found in $root (WEB_BUILD=0: build with make web and copy infra/web-dist to the server)"
    elif ! grep -q "_expo" "$root/index.html"; then
      fail "$root/index.html is the placeholder page, not the app. Set WEB_ROOT=./web-dist and copy the built app there"
    else
      pass "web app present in $root"
      grep -rqE '"[0-9a-f]{64}"' "$root/_expo" 2>/dev/null && pass "an admin recovery public key is built into the web app" \
        || warn "no admin recovery public key found in the web bundle: the Admin can help me recover option will be disabled"
    fi
  fi
  [ -n "${ADMIN_EMAILS:-}" ] && pass "ADMIN_EMAILS set" || warn "ADMIN_EMAILS is empty: on an empty server whoever signs up first becomes the admin"
  [ "${ALLOW_SIGNUP:-false}" = "true" ] && warn "ALLOW_SIGNUP=true: anyone who reaches the site can create an account. Set false once your testers have joined" || warn "ALLOW_SIGNUP=false: signup closes after the first account; testers see an error until you set true"
  if [ -n "${SMTP_HOST:-}" ]; then
    [ -n "${SMTP_USER:-}" ] && [ -n "${SMTP_PASSWORD:-}" ] && pass "SMTP user and password set" || fail "SMTP_HOST is set but SMTP_USER or SMTP_PASSWORD is empty"
    [ -n "${SMTP_FROM:-}" ] && pass "SMTP_FROM set" || warn "SMTP_FROM is empty: mail is sent from no-reply@localhost and may be rejected"
  else
    warn "SMTP_HOST is empty: no sign in code or recovery emails will be sent"
  fi
  case "${INBOX_RETENTION_DAYS:-14}" in ''|*[!0-9]*) fail "INBOX_RETENTION_DAYS must be a number" ;; *) pass "INBOX_RETENTION_DAYS=${INBOX_RETENTION_DAYS:-14}" ;; esac
}

post() {
  COMPOSE="docker compose --env-file $ENV_FILE -f infra/docker-compose.yml -f infra/docker-compose.vps.yml"
  [ -n "${SMTP_HOST:-}" ] && COMPOSE="$COMPOSE -f infra/docker-compose.mail.yml"
  bad="$($COMPOSE ps --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null | grep -vE 'running (healthy)?$' | grep -vE ' running $' || true)"
  [ -z "$bad" ] && pass "all containers running" || fail "containers not running or unhealthy: $bad"
  body="$(curl -sf -H "Host: ${APP_DOMAIN}" "$LOCAL/api/v1/health" || true)"
  echo "$body" | grep -q '"status":"ok"' && pass "API health through the proxy port" || fail "API health failed at $LOCAL (got '$body')"
  echo "$body" | grep -q '"db":"up"' && pass "database up" || fail "database not up"
  code="$(curl -s -o /dev/null -w '%{http_code}' -H "Host: ${APP_DOMAIN}" -H 'Content-Type: application/json' --data '{"email":"check@example.invalid","auth_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA="}' "$LOCAL/api/v1/auth/login")"
  case "$code" in 401) pass "server keys loaded (unknown login gives 401)" ;; 503) fail "login gives 503: master_key, hmac_key or jwt_key not loaded" ;; *) fail "login with an unknown email gave $code (want 401)" ;; esac
  page="$(curl -s -H "Host: ${APP_DOMAIN}" "$LOCAL/")"
  echo "$page" | grep -q "_expo" && pass "the app is served at /" || fail "/ does not serve the app (placeholder page or wrong WEB_ROOT)"
  hdr="$(curl -sI -H "Host: ${APP_DOMAIN}" "$LOCAL/api/v1/health")"
  echo "$hdr" | grep -qi "cache-control: no-store" && pass "API answers are not cached" || fail "API Cache-Control header missing: caddy runs an old Caddyfile. Run sh infra/vps/deploy.sh, which starts it fresh"
  if [ -n "${SMTP_HOST:-}" ]; then
    out="$($COMPOSE exec -T api python -c "
import smtplib, ssl, os
h, p = os.environ['SMTP_HOST'], int(os.environ.get('SMTP_PORT') or 465)
mode = os.environ.get('SMTP_SECURITY', 'auto')
ssl_first = mode == 'ssl' or (mode == 'auto' and p == 465)
try:
    s = smtplib.SMTP_SSL(h, p, timeout=15, context=ssl.create_default_context()) if ssl_first else smtplib.SMTP(h, p, timeout=15)
    if not ssl_first: s.starttls(context=ssl.create_default_context())
    s.login(os.environ['SMTP_USER'], os.environ['SMTP_PASSWORD']); s.quit(); print('ok')
except Exception as e:
    print('error', type(e).__name__)
" 2>&1 | tail -1)"
    [ "$out" = "ok" ] && pass "SMTP login works from inside the API container" || fail "SMTP login from the API container failed: $out (wrong password, port or security setting; compose must pass SMTP_PASSWORD)"
  fi
  # arthashastras is the site file of the current address, arthashastra that of the old one.
  seen=0
  for site in /etc/nginx/sites-enabled/arthashastras /etc/nginx/sites-enabled/arthashastra; do
    [ -e "$site" ] || continue
    seen=1
    if [ ! -r "$site" ]; then
      warn "cannot read $site: check by hand that it has proxy_request_buffering off and client_body_buffer_size 20m"
    elif grep -qE '^[[:space:]]*proxy_request_buffering[[:space:]]+off;' "$site" && grep -qE '^[[:space:]]*client_body_buffer_size[[:space:]]+20m;' "$site"; then
      pass "nginx streams uploads to the app in $site (nothing written to /var/lib/nginx/body)"
    else
      fail "nginx site $site lacks proxy_request_buffering off or client_body_buffer_size 20m: uploads and PDF passwords can be written to disk. Add the three lines marked uploads in infra/vps/nginx-arthashastra.conf to that file (certbot edited it, so do not copy over it), then sudo nginx -t and reload"
    fi
  done
  if [ "$seen" = 0 ] && command -v nginx >/dev/null 2>&1; then
    warn "no Arthashastra site found in /etc/nginx/sites-enabled: check by hand that yours has proxy_request_buffering off and client_body_buffer_size 20m"
  fi
  if curl -sf -m 10 "https://${APP_DOMAIN}/api/v1/health" >/dev/null 2>&1; then
    pass "public https://${APP_DOMAIN} answers"
    curl -sI -m 10 "https://${APP_DOMAIN}/api/v1/health" | grep -qi "strict-transport-security" && pass "HSTS header present" || warn "no HSTS header on the public address"
  else
    fail "https://${APP_DOMAIN} does not answer. Check: DNS points to this server, the host proxy (nginx or Caddy) is installed and reloaded, the certificate was issued, and its port matches PROXIED_PORT=${PORT}. Without HTTPS the browser also drops the sign in cookie"
  fi
}

# Explains a failed start: which service is unhealthy, why, and what the web container actually serves.
why() {
  COMPOSE="docker compose --env-file $ENV_FILE -f infra/docker-compose.yml -f infra/docker-compose.vps.yml"
  [ -n "${SMTP_HOST:-}" ] && COMPOSE="$COMPOSE -f infra/docker-compose.mail.yml"
  echo "== services"; $COMPOSE ps 2>&1 | cut -c1-200
  for svc in $($COMPOSE ps --format '{{.Service}}|{{.Health}}|{{.State}}' 2>/dev/null | awk -F'|' '$2=="unhealthy" || $3!="running" {print $1}'); do
    echo "== $svc: last health check results"
    cid="$($COMPOSE ps -q "$svc" 2>/dev/null | head -1)"
    [ -n "$cid" ] && docker inspect "$cid" --format '{{range .State.Health.Log}}exit {{.ExitCode}}: {{.Output}}{{end}}' 2>&1 | tail -4 | cut -c1-300
    echo "== $svc: last log lines"; $COMPOSE logs --no-color --tail 20 "$svc" 2>&1 | cut -c1-220
  done
  web="$($COMPOSE ps -q web 2>/dev/null | head -1)"
  if [ -n "$web" ]; then
    echo "== web: what the container serves from /srv"
    docker exec "$web" sh -c 'ls -la /srv | head -12; echo "index.html: $( [ -f /srv/index.html ] && echo present || echo MISSING )"' 2>&1 | cut -c1-200
    echo "(an empty /srv or a missing index.html makes the health check get 404 and the container unhealthy: check WEB_ROOT, WEB_BUILD and that infra/web-dist holds the built app)"
  fi
  echo "== web root on the host: infra/$(echo "${WEB_ROOT:-./web}" | sed 's#^\./##')"; ls -la "infra/$(echo "${WEB_ROOT:-./web}" | sed 's#^\./##')" 2>&1 | head -8
}

case "$mode" in pre) pre ;; post) post ;; why) why; exit 0 ;; *) echo "usage: sh infra/vps/check.sh pre|post|why"; exit 2 ;; esac
[ "$FAILS" -eq 0 ] && echo "OK: $mode checks passed" || { echo "$FAILS check(s) failed"; exit 1; }
