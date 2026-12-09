# Arthashastra - Claude Code Project Guide

Arthashastra (working name, RajibLabs) is an agentic personal finance app for India. It captures transactions from bank SMS, bank statements, CAS investment statements, an Excel tracker and manual entry, classifies every rupee, tracks recurring payments and investments, sends reminders and answers questions about the money of the user.

Phase 1 has one user (the owner). Phase 2 adds 3 to 5 testers. Phase 3 is a public beta.

## Read before any task

| Doc | Purpose |
| --- | --- |
| docs/01-PRD.md | Features, scope, out of scope |
| docs/02-ARCHITECTURE.md | Containers, modules, diagrams |
| docs/03-DATA-MODEL.md | Tables, columns, encryption flags |
| docs/04-API.md | REST endpoints and contracts |
| docs/05-AGENT-RUNTIME.md | Background agents, jobs, orchestration |
| docs/06-CLASSIFICATION-RULES.md | Categories, bank codes, identification and validation rules |
| docs/07-SECURITY.md | Encryption, auth, hardening, privacy |
| docs/08-QA-PLAN.md | Test layers, tools, quality gates |
| docs/09-ACCEPTANCE-CRITERIA.md | Feature acceptance tests (the definition of done) |
| docs/10-BUILD-PLAN.md | Milestones in build order |
| docs/11-UI-SPEC.md | Arthashastra design system, Stitch screen map, required fixes, components, gap screens, design QA |
| design/stitch/ | Stitch HTML screens, kosh_design_system.md, reference PNGs (visual source of truth) |

## Hard rules

1. **Python libraries only, no third-party APIs.** Every capability (PDF parsing, CAS parsing, encryption, push, scheduling, ML) uses an open-source library running inside our containers. The single allowed external call is GPT-5 nano through the `openai` SDK, behind `LLM_ENABLED` (default `false`). The app must be fully functional with it off.
2. **Never store PDF passwords, full account numbers or plain-text SMS.** Personal SMS never leave the phone. A bank SMS body is kept (encrypted) only while its parse fails, max 30 days. See docs/07-SECURITY.md.
3. **Money is stored as integer paise** (`BIGINT`). Never use floats for money.
4. **Every label has provenance:** `rule_id`, `confidence`, `source`. No silent classification.
5. **Agents are idempotent.** Re-running any job must not create duplicates.
6. **No investment product advice.** Insights cover budgeting and cash flow only.
7. **Validate before change:** read the existing code and tests first, do not break what works, run the QA gate before marking anything done.
8. **No apostrophes in user-facing copy** (house style).

## Stack

| Layer | Choice |
| --- | --- |
| Client | Expo (React Native) + expo-router + NativeWind v4 (Arthashastra tokens). Web build = PWA (main app). Android build = SMS companion. Fonts and icons bundled (Expo Google Fonts packages, Material Symbols SVG), no CDNs |
| API | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2 (async), Alembic |
| Worker | Same Python package, Procrastinate (PostgreSQL job queue + periodic tasks) |
| Database | PostgreSQL 16 with pgcrypto |
| Parsing | pdfplumber, pikepdf, pandas, openpyxl, casparser, cas2json (fallback), rapidfuzz |
| ML | scikit-learn (TF-IDF + LogisticRegression), joblib |
| Security | cryptography (AES-256-GCM), argon2-cffi, pyotp, webauthn, slowapi |
| Notifications | pywebpush (VAPID), smtplib (optional) |
| Reverse proxy | Caddy (automatic Lets Encrypt TLS) |
| Deploy | Docker Compose on the owner VPS |

## Repo layout

```
apps/client/            Expo app (web PWA + Android companion)
services/arthashastra/      Python package
  api/                  FastAPI routers, schemas, deps
  agents/               Procrastinate tasks (one module per agent)
  parsers/              sms/, statements/, cas/, excel/
  classify/             rules engine, bank codes, ML, LLM adapter
  recurring/  portfolio/  notify/  insights/  chat/
  security/             crypto, auth, masking
  db/                   models, session, migrations (alembic)
services/tests/         unit/, integration/, contract/, fixtures/
fixtures/sms/<bank>/    real anonymised SMS samples + expected JSON
infra/                  docker-compose.yml, Caddyfile, backup scripts
docs/                   specs listed above
design/stitch/          Stitch screens and design system (do not edit; copy from)
```

## Commands

```
make dev          # docker compose up api worker db web
make test         # pytest -q (unit + integration with testcontainers)
make lint         # ruff check, ruff format --check, mypy --strict services/arthashastra
make security     # bandit -r, pip-audit, semgrep --config auto, gitleaks detect
make e2e          # playwright test (PWA)
make accuracy     # python -m arthashastra.classify.eval  (must report >= 95%)
make qa           # all of the above; must pass before a task is done
```

## Working method for Claude Code

- The main session is the orchestrator. Delegate to subagents in `.claude/agents/` by area and load the matching skill from `.claude/skills/`.
- Build in the milestone order in docs/10-BUILD-PLAN.md. One milestone per branch.
- For each task: plan, then tests first for parsers and rules, then implementation, then `make qa`, then a code-reviewer pass, then update docs.
- Record decisions in `docs/decisions/NNN-title.md` (short ADRs).
- Log progress per milestone in `docs/progress.md` (date, what changed, tests added, open issues).
