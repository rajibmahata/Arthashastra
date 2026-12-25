# ADR 006: Shared VPS, Caddy behind the host reverse proxy

Status: proposed (2026-12-15)

## Context
The owner VPS (`167.86.102.41`) already serves the learnzzy site on 80 and 443. The app
goes on a subdomain of the learnzzy site (moved to its own domain by ADR 020). The default compose stack publishes its
own Caddy on 80 and 443, which would clash.

## Decision
A compose overlay `infra/docker-compose.vps.yml` publishes Caddy on `127.0.0.1:8088`
only and mounts `infra/Caddyfile.proxied` (plain HTTP, same headers, routes and body
caps). The host proxy terminates TLS for the subdomain (nginx with certbot, or host Caddy)
and overwrites `X-Forwarded-For`. App Caddy trusts forwarding headers only from private
addresses (the Docker bridge), parses them strictly from the right, and sends uvicorn a
single `X-Forwarded-For` with the client IP, so rate limits and audit IPs stay per client.

## Consequences
- learnzzy is untouched apart from one extra vhost on the host proxy.
- Two Caddyfiles must be kept in step (headers, body caps, routes).
- TLS settings (HSTS, protocols) for the subdomain are owned by the host proxy.
- The default stack (`infra/docker-compose.yml` alone) still works for a dedicated host.
