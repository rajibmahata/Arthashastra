# Deploy on the shared VPS (arthashastras.com)

Moving a server that already runs at `arthashastra.learnzzy.com`: follow `docs/runbooks/change-domain.md` instead of steps 1 to 6.

Target: VPS `167.86.102.41`, which already serves the learnzzy site on ports 80 and 443.
Arthashastra runs as its own Docker Compose stack. Its Caddy listens on `127.0.0.1:8088`
only, and the host reverse proxy that already serves learnzzy adds this address and its
TLS certificate. Nothing of the learnzzy site changes. Why: ADR 006.

```
browser --https--> host nginx / host Caddy (learnzzy + arthashastra vhosts, TLS)
                     --http 127.0.0.1:8088--> arthashastra caddy --> api, web
                                                (db, worker, backup on the internal network)
```

## 1. DNS

At the DNS provider of `arthashastras.com`, add:

| Type | Name | Value | TTL |
| --- | --- | --- | --- |
| A | `@` | `167.86.102.41` | 300 |
| A | `www` | `167.86.102.41` | 300 |

Check from any machine: `nslookup arthashastras.com` returns `167.86.102.41`.
If the domain is behind Cloudflare, set the record to DNS only (grey cloud) until the
certificate is issued.

## 2. Server prerequisites (once)

```sh
ssh <user>@167.86.102.41
# Which proxy owns 80/443 today? Decides step 5.
sudo ss -ltnp '( sport = :80 or sport = :443 )'
# Docker Engine with the compose plugin (skip if `docker compose version` works)
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"   # log out and in again
# Port 8088 must be free (change PROXIED_PORT in step 4 if not)
sudo ss -ltnp '( sport = :8088 )'
```

Memory: the stack needs about 300 MB idle and has limits adding up to about 1.6 GB.

## 3. Code and secrets

```sh
sudo mkdir -p /opt/arthashastra && sudo chown "$USER" /opt/arthashastra
# private repo: add a read-only deploy key (GitHub repo Settings, Deploy keys) or use a token
git clone git@github.com:rajibmahata/Arthashastra.git /opt/arthashastra
cd /opt/arthashastra
```

Backup key (do this on your own computer, not on the VPS; the private key never goes to
the server):

```sh
age-keygen -o arthashastra-backup.key     # keep this file offline and safe
# copy the "Public key: age1..." value
```

On the VPS:

```sh
cd /opt/arthashastra
mkdir -p secrets && chmod 700 secrets
printf '%s' 'age1...your public key...' > secrets/age_recipient && chmod 644 secrets/age_recipient
python3 infra/scripts/gen_secrets.py      # creates db_password, master_key, hmac_key, jwt_key; keeps age_recipient
```

Copy `secrets/master_key` and `secrets/hmac_key` to your password manager. Without the
master key the encrypted data cannot be read, even from a backup.

## 4. Settings

```sh
cp infra/vps/vps.env.example infra/vps/vps.env
# edit only if 8088 or the 10.89.47.0/24 subnet is taken
```

Fill in `ADMIN_EMAILS` (your email, so you get the admin role when you sign up; only the first admin is made this way) and, for email, the `SMTP_*` lines.
**Put any value that has a space or a symbol such as `$ & ( ) ;` in single quotes**, for example
`SMTP_PASSWORD='p@ss$word'`. Without quotes the shell and docker compose read it wrongly, and `deploy.sh` refuses to start.
Keep `ALLOW_SIGNUP=true` until the account you want exists, or signup shows an error once the first account is taken.

## 5. Host reverse proxy

**If nginx owns 80/443** (most likely):

```sh
sudo cp infra/vps/nginx-arthashastra.conf /etc/nginx/sites-available/arthashastras
sudo ln -s /etc/nginx/sites-available/arthashastras /etc/nginx/sites-enabled/arthashastras
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d arthashastras.com -d www.arthashastras.com --redirect
```

**Already installed before 2026-12-19 (CR-049):** nginx was writing uploads (statements, CAS, Excel and the
PDF password sent with them) to `/var/lib/nginx/body` before passing them on. certbot has edited the site file,
so do not copy over it. Add these lines by hand and reload:

```sh
sudo nano /etc/nginx/sites-available/arthashastra
#   in the server block that has "listen 443", next to client_max_body_size 20m:
#       client_body_buffer_size 20m;
#       client_body_in_file_only off;
#   inside "location / { ... }" of that same block:
#       proxy_request_buffering off;
sudo nginx -t && sudo systemctl reload nginx
sudo rm -f /var/lib/nginx/body/*     # remove any upload that was spooled before the fix
sh infra/vps/check.sh post            # run as a user that can read the site file (sudo -E works)
```

**If a host Caddy owns 80/443**: append `infra/vps/Caddyfile.host-snippet` to the host
Caddyfile and `sudo systemctl reload caddy`. TLS is automatic.

**If the learnzzy site itself runs in Docker** and publishes 80/443 from a container
(nginx-proxy, Traefik, etc.), share what `ss` and `docker ps` print and the right
snippet will be added.

## 6. Start

```sh
cd /opt/arthashastra
sh infra/vps/deploy.sh
```

It runs the preflight check, builds the image, starts every service (removing ones that no longer exist), runs
migrations and seeds, waits for health on `127.0.0.1:8088`, then runs the postflight check. When `SMTP_HOST` is set it adds
`infra/docker-compose.mail.yml`, which gives the API one outbound network: the stack network is `internal: true` (no
internet), so without it the API could never reach the mail server.

## 6b. Validate a deployment

`sh infra/vps/check.sh pre` and `sh infra/vps/check.sh post` can be run at any time. Each line is PASS, WARN or FAIL and no
secret value is printed.

| Check | What it catches |
| --- | --- |
| pre: quoting of every value | a password with a space or symbol that breaks the shell and compose |
| pre: `RP_ID`, `RP_ORIGIN`, `ALLOWED_ORIGINS` agree with `APP_DOMAIN` | the browser is refused (cross origin) or passkeys are bound to the wrong name |
| pre: secrets present | the API refuses to start |
| pre: the web app is in `WEB_ROOT`, not the placeholder page; an admin public key is built in | a blank or placeholder site, or the Admin can help me recover option disabled |
| pre: `ADMIN_EMAILS`, `ALLOW_SIGNUP`, SMTP lines | no admin, signup closed, no email |
| post: containers healthy, health, unknown login gives 401 | a stopped container, a missing server key (503) |
| post: the app is served at `/` | the placeholder page, a wrong `WEB_ROOT` |
| post: SMTP login from inside the API container | wrong password or port, blocked outbound port, no outbound network |
| post: `https://APP_DOMAIN` answers | DNS, the host proxy, the certificate. Without HTTPS the browser also drops the sign in cookie |

**`container arthashastra-web-1 is unhealthy`**: the web container checks its own home page, and gets 404 when the folder it
serves (`WEB_ROOT`, normally `infra/web-dist`) has no `index.html`. Typical causes: the web build failed or was skipped
(`WEB_BUILD=0` with nothing copied), or `WEB_ROOT` points at an empty folder. `deploy.sh` now prints the reason itself, and
`sh infra/vps/check.sh why` prints it at any time (unhealthy services, their last health results and logs, and what the web
container actually sees in `/srv`). On a server using SELinux, an unreadable bind mount gives the same symptom.

If registration still fails, open the browser developer tools, Network tab, press the failing request, and note its status
and the `type` in the answer; `docker compose ... logs api` shows the server side.

## 7. Create the owner account

Open `https://arthashastras.com` and sign up. Signup closes after the first
account (`ALLOW_SIGNUP=false`). To let testers in later, set `ALLOW_SIGNUP=true` in
`infra/vps/vps.env` and run `deploy.sh` again.

## Updating

```sh
cd /opt/arthashastra && git pull && sh infra/vps/deploy.sh
```

## Notes

- Another admin later: `docker compose --env-file infra/vps/vps.env -f infra/docker-compose.yml -f infra/docker-compose.vps.yml exec api python -m arthashastra.cli make-admin`, then type the email.
- Passkeys are bound to `arthashastras.com` (RP_ID). Moving to another domain
  means enrolling passkeys again.
- Postgres is never published. Only `127.0.0.1:8088` is opened, and only on loopback.
- The host proxy must overwrite `X-Forwarded-For` with the client address (the nginx
  file does). Rate limits and the audit log key on it.
- The web app is built by `deploy.sh` on the VPS (Node runs in a throwaway `node:22` container, npm cache in the `arthashastra-npm-cache` volume) and served from `infra/web-dist`. Put the admin recovery public key in `EXPO_PUBLIC_ADMIN_PUBLIC_KEY` in `vps.env` first; empty turns admin recovery at signup off. To build elsewhere instead, set `WEB_BUILD=0` and copy a `make web` output to `infra/web-dist`. The Android APK, once built, goes in `infra/web-dist/downloads/` as `arthashastra.apk` with a `.sha256` next to it; the build keeps that folder. The public front page (`/welcome`, shown to signed out visitors at the web address) links to that file and shows the fingerprint from the `.sha256`, so publish both together.
- The web container sends the Content-Security-Policy and caching headers (`infra/web/Caddyfile`); the API answers carry `no-store`. `make zap` checks this against the dev stack.
- Backups land in the `backups` Docker volume (age encrypted, 14 days). Copy them off
  the VPS regularly: see docs/runbooks/backup-restore.md.
