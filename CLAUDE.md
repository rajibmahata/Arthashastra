# Arthashastra - Claude Code Project Guide

Arthashastra (RajibLabs) is an agentic, **local-first** personal finance app for India. It captures transactions from bank SMS, bank statements, CAS investment statements, an Excel tracker and manual entry, classifies every rupee, tracks recurring payments and investments, sends reminders and answers questions about the money of the user.

**Financial data lives only on the user devices.** The server processes data statelessly, stores only encrypted sync records it cannot read, and manages accounts and admin-approved recovery.

Phase 1: one user (the owner, who is also the admin). Phase 2: 3 to 5 testers. Phase 3: public beta.
Repo: https://github.com/rajibmahata/Arthashastra

## Read before any task

| Doc | Purpose |
| --- | --- |
| docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md | **Read first.** Keys, password, recovery, sync, what runs where |
| docs/01-PRD.md | Features, scope, out of scope |
| docs/02-ARCHITECTURE.md | Components, containers, code layout, flows |
| docs/03-DATA-MODEL.md | Device database and server database |
| docs/04-API.md | Endpoints: auth, keys, recovery, admin, sync, stateless processing |
| docs/05-AGENT-RUNTIME.md | Device agents and stateless server agents |
| docs/06-CLASSIFICATION-RULES.md | Categories, bank codes, rule layers, validation rules |
| docs/07-SECURITY.md | Data classes, controls, recovery safeguards |
| docs/08-QA-PLAN.md | Test layers, tools, quality gates |
| docs/09-ACCEPTANCE-CRITERIA.md | Acceptance tests (definition of done) |
| docs/10-BUILD-PLAN.md | Milestones in build order |
| docs/11-UI-SPEC.md | Design system, Stitch screen map, fixes, components, gap screens, design QA |
| design/stitch/ | Stitch HTML screens, kosh_design_system.md, reference PNGs (visual source of truth) |

## Hard rules

1. **Local-first:** the server never stores readable financial data. No server table may hold amounts, merchants, transactions, balances or holdings. /process/* endpoints persist nothing and never log bodies.
2. **Keys:** the password never leaves the device; the Data Key (DK) only leaves as wrapped blobs; the admin recovery private key never exists on the server or in git.
3. **Python libraries only, no third-party APIs.** The single allowed external call is GPT-5 nano via /llm/proxy, behind `LLM_ENABLED` (default `false`), with masked prompts.
4. **Never store PDF passwords, full account numbers, OTP or personal SMS** anywhere.
5. **Money is integer paise.** No floats for money.
6. **Every label has provenance:** rule_id, confidence, label_source.
7. **Idempotent everything:** source_hash for inputs, idempotency keys for sync pushes.
8. **No investment product advice.** Budgeting and cash flow only.
9. **Validate before change:** read existing code and tests, do not break what works, run `make qa` before done.
10. **No apostrophes in user-facing copy** (house style).

## Stack

| Layer | Choice |
| --- | --- |
| Client | Expo (React Native) + expo-router + NativeWind v4. Android app = primary store (SMS, background alerts). Web build = PWA (laptop view, uploads, admin panel). Fonts and icons bundled, no CDNs |
| Client core | `packages/core` TypeScript: libsodium crypto, device DB (expo-sqlite + SQLCipher on Android, sql.js in PWA), sync engine, device agents, ML inference, chat tools |
| API | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic; stateless processing + account/keys/sync/admin |
| Database (server) | PostgreSQL 16: accounts, wrapped keys, ciphertext sync records, recovery requests, audit |
| Parsing | pdfplumber, pikepdf, pandas, openpyxl, casparser, cas2json, rapidfuzz |
| ML | scikit-learn training on server (stateless), inference on device from JSON weights |
| Crypto | libsodium (react-native-libsodium, libsodium-wrappers-sumo), PyNaCl, argon2-cffi, pyotp, webauthn |
| Alerts | Android local notifications (expo-notifications + expo-background-task); PWA on open; optional SMTP email for account emails only |
| Admin tool | `tools/recover` Python CLI, offline |
| Deploy | Docker Compose: caddy, web, api, postgres, backup |

## Repo layout

```
apps/client/              Expo app (Android + PWA + /admin)
packages/core/            crypto, db, sync, agents, ml, chat (TypeScript)
services/arthashastra/    Python API
tools/recover/            offline admin recovery CLI
services/tests/  packages/core/test/  apps/client/e2e/  apps/client/maestro/
fixtures/                 anonymised SMS, statements, CAS, labelled set, crypto test vectors
infra/                    docker-compose.yml, Caddyfile, backup scripts
docs/  design/stitch/
```

## Commands

```
make dev        # docker compose up web api postgres + expo start
make test       # pytest (API, tools) + vitest (packages/core)
make lint       # ruff, mypy --strict, eslint, tsc
make security   # bandit, pip-audit, semgrep, gitleaks, npm audit
make e2e        # Playwright (PWA) + Maestro (Android) when present
make accuracy   # classification eval (>= 95%)
make qa         # all of the above; must pass before a task is done
```

## Working method

- The main session orchestrates; delegate to subagents in `.claude/agents/` and load skills from `.claude/skills/`.
- Build in the milestone order of docs/10-BUILD-PLAN.md, one branch per milestone.
- For each task: plan, tests first, implement, `make qa`, code-reviewer, docs.
- Decisions in `docs/decisions/NNN-title.md`; progress in `docs/progress.md`.
- Every change request from the owner goes in `docs/CHANGE-REQUESTS.md` the moment it is asked (ID, date, request, status, pull request) and is updated as it moves. Never put secrets or personal data in it.
