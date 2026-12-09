# 02 - Architecture

## Principles

- Phones capture; the Python backend thinks.
- One PostgreSQL database holds data, the job queue and the audit log.
- Deterministic first: rules and classic ML; the LLM is optional and last.
- Library-only: no third-party APIs except optional GPT-5 nano.

## Deployment (Docker Compose on VPS)

```mermaid
flowchart LR
  subgraph Clients
    PWA[PWA - Expo web]
    AND[Android companion - Expo Android]
    IOS[iPhone Shortcut]
  end
  subgraph VPS[VPS - Docker Compose]
    CADDY[caddy :443 TLS]
    WEB[web - static PWA build]
    API[api - FastAPI + uvicorn]
    WRK[worker - Procrastinate agents]
    DB[(postgres 16 + pgcrypto)]
    BKP[backup - pg_dump + age encryption, cron]
  end
  LLM[GPT-5 nano - optional, masked data]
  PWA --> CADDY
  AND --> CADDY
  IOS --> CADDY
  CADDY --> WEB
  CADDY --> API
  API --> DB
  WRK --> DB
  BKP --> DB
  WRK -. LLM_ENABLED .-> LLM
  API -. chat only .-> LLM
```

| Container | Image | Memory limit | Notes |
| --- | --- | --- | --- |
| caddy | caddy:2 | 64 MB | Only public port (443, 80 for ACME) |
| web | caddy:2 (static files) or nginx | 64 MB | Expo web export, service worker, manifest |
| api | python:3.12-slim | 384 MB | uvicorn, 2 workers |
| worker | same image as api | 512 MB | `procrastinate worker --concurrency 4` |
| postgres | postgres:16 | 512 MB | Volume on encrypted disk; not exposed publicly |
| backup | postgres:16 + age | 64 MB | Nightly encrypted dump, 14 day retention |

## Python package modules

| Module | Responsibility |
| --- | --- |
| api | Routers, auth, request validation, enqueue jobs |
| agents | Procrastinate task definitions (one file per agent) |
| parsers.sms | Per-bank regex templates, sender ID allowlist, short-code dictionary |
| parsers.statements | pdfplumber tables, pikepdf decrypt in memory, CSV/XLSX via pandas |
| parsers.cas | casparser, cas2json fallback |
| parsers.excel | openpyxl/pandas with saved column mapping |
| classify | Normaliser, rule engine, merchant directory, ML model, LLM adapter, eval |
| recurring | Series detection, next due prediction |
| portfolio | Holdings, net worth, SIP to CAS matching |
| notify | Alert rules, pywebpush, smtplib |
| insights | Monthly metrics and report |
| chat | Tool definitions, tool-calling loop, answer with citations to transactions |
| security | AES-GCM field crypto, HMAC search keys, masking, auth (argon2, TOTP, WebAuthn) |
| db | SQLAlchemy models, Alembic migrations |

## Request and data flow

```mermaid
sequenceDiagram
  participant A as Android companion
  participant API as FastAPI
  participant Q as procrastinate_jobs
  participant W as Worker agents
  participant DB as PostgreSQL
  A->>A: read SMS, keep bank senders only, drop OTP
  A->>API: POST /ingest/sms (batch, idempotency key)
  API->>DB: insert raw_events (encrypted body, sha256 hash)
  API->>Q: enqueue parse_event(event_id)
  W->>DB: parse -> transaction (status=parsed)
  W->>Q: enqueue dedup -> classify -> validate
  W->>DB: final labels, confidence, rule_id
  W->>Q: enqueue recurring_update, alerts_check
```

## Client

- One Expo codebase. `expo export --platform web` produces the PWA (manifest, service worker, offline shell, web push subscription).
- Android build adds the SMS module (`react-native-get-sms-android`) and a background sync task. Distributed as APK from the PWA Sources page; registered under an Android limited-distribution developer account.
- The Android app is a thin companion: permission onboarding, sender filter, sync status. All screens beyond that load the same UI as the PWA.

## Configuration (env)

`DATABASE_URL`, `MASTER_KEY` (base64 32 bytes, from Docker secret), `HMAC_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `LLM_ENABLED=false`, `OPENAI_API_KEY` (only if enabled), `LLM_MONTHLY_TOKEN_CAP`, `SMTP_*` (optional), `ALLOWED_ORIGINS`.
