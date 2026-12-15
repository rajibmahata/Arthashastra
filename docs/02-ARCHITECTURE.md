# 02 - Architecture (local-first)

Read docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md first.

## Principles

- Financial data lives on devices; the server stores no readable financial data.
- The Python API is stateless for processing and stores only ciphertext for sync.
- Deterministic first: rules and classic ML; the LLM is optional and last.
- Library-only: no third-party APIs except optional GPT-5 nano (proxied, masked).

## Components

```mermaid
flowchart LR
  subgraph Devices[User devices - hold the real data]
    AND[Android app<br/>SQLCipher DB<br/>SMS capture<br/>device agents<br/>local alerts]
    PWA[PWA on laptop<br/>in-memory SQLite<br/>uploads, dashboards, chat]
    IOS[iPhone Shortcut<br/>forwards SMS text]
  end
  subgraph VPS[VPS - Docker Compose]
    CADDY[caddy 443]
    WEB[web - static PWA]
    API[api - FastAPI<br/>process, sync, auth, admin]
    DB[(postgres<br/>accounts, wrapped keys,<br/>ciphertext sync records)]
    BKP[backup - encrypted dump]
  end
  ADMIN[Admin laptop<br/>offline recovery key<br/>arthashastra-recover CLI]
  LLM[GPT-5 nano - optional]
  AND --> CADDY
  PWA --> CADDY
  IOS --> CADDY
  CADDY --> WEB
  CADDY --> API
  API --> DB
  BKP --> DB
  ADMIN -. approve and re-wrap .-> API
  API -. masked prompt .-> LLM
```

Note: there is no separate worker container. Server processing is synchronous and stateless; background work (recurring, validation, reminders, insights) runs on devices.

| Container | Memory limit | Role |
| --- | --- | --- |
| caddy | 64 MB | TLS, only public port |
| web | 64 MB | Static Expo web build (PWA) incl. /admin route |
| api | 512 MB | FastAPI: /process/*, /sync/*, /auth/*, /keys/*, /admin/*, /ml/train, /llm/proxy |
| postgres | 256 MB | Accounts, wrapped keys, devices, ciphertext sync records, recovery requests, audit |
| backup | 64 MB | Nightly pg_dump encrypted with age (contents already ciphertext) |

## Code layout

```
apps/client/              Expo app: Android (primary store, SMS, alerts) + web PWA (+ /admin)
packages/core/            TypeScript shared by both builds:
  crypto/                 libsodium wrappers: Argon2id split, DK wrap/unwrap, record encryption
  db/                     device schema, migrations (expo-sqlite / sql.js)
  sync/                   push, pull, HLC, conflict rules, snapshots
  agents/                 device agents: dedup, validate, recurring, portfolio, insights, alerts
  ml/                     TF-IDF tokeniser + linear model inference from server weights
  chat/                   SQL tools for the chat agent, prompt builder with masking
services/arthashastra/    Python API (stateless processing + sync store + auth + admin)
  api/  parsers/  classify/  ml/  sync/  auth/  admin/  llm/  security/  db/
tools/recover/            Python offline CLI for admin recovery (PyNaCl)
fixtures/                 anonymised SMS, statements, CAS, labelled transactions, crypto test vectors
```

## Request flows

**SMS:** Android filter -> `POST /process/sms` (text + rules snapshot) -> parsed + classified result -> device agents -> local DB -> encrypted record -> `POST /sync/push`.

**Statement / CAS / Excel (from PWA or Android):** file + password -> `POST /process/{statement,cas,excel}` -> rows returned -> device dedup/reconcile -> local DB -> sync push. Server keeps nothing.

**Re-apply a rule:** device sends affected transactions (minimal fields) with the new rule set to `POST /process/classify`, applies returned labels locally.

**ML training:** device sends labelled examples (normalised text, mode, amount bucket, label) to `POST /ml/train`, receives JSON weights, stores them locally (synced encrypted).

**Chat (phase 2):** device runs SQL tools locally, builds a masked prompt with the numbers, calls `POST /llm/proxy` (if enabled); the answer is rendered with links to local transactions.

## Configuration (server env)

`DATABASE_URL`, `SERVER_SECRET` (encrypts account emails at rest), `HMAC_KEY`, `LLM_ENABLED=false`, `OPENAI_API_KEY` (only if enabled), `LLM_MONTHLY_TOKEN_CAP`, `SMTP_*`, `ALLOWED_ORIGINS`, `ADMIN_EMAILS`.
The admin recovery **public** key is compiled into the client (`ADMIN_RECOVERY_PUBLIC_KEY`). The private key is never configured on the server.
