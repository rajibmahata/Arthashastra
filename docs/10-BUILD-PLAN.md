# 10 - Build Plan for Claude Code

Build in order. One milestone per branch. Each milestone ends with `make qa` green, a code-reviewer approval and an entry in docs/progress.md.

| # | Milestone | Lead subagent | Support | Done when |
| --- | --- | --- | --- | --- |
| M0 | Repo scaffold: monorepo layout, Docker Compose (caddy, web, api, worker, postgres, backup), Makefile, CI, pre-commit | devops-engineer | solution-architect | `make dev` starts all containers; `/health` green; CI runs empty test suite |
| M1 | Security foundation: crypto module (AES-GCM envelope, HMAC), keygen, masking, auth (argon2, TOTP, passkeys), audit log; owns the tables users, webauthn_credentials, audit_log, devices, sessions, recovery_codes and the wrapped data key (ADR 002); first user via CLI (ADR 003) | security-engineer | backend-engineer | ACS.1, ACS.2, AC1.2 pass; crypto unit tests 100% |
| M2 | Data model + migrations + seed taxonomy, merchant directory, system rules | database-engineer | data-parser-engineer | Alembic upgrade/downgrade clean; seed loads; AC1.1 passes |
| M3 | Agent runtime: Procrastinate setup, ingest agent, retry policy, health, housekeeping | backend-engineer | devops-engineer | AC2.2 passes; failed job creates alert |
| M4 | SMS parser + short codes for owner banks with golden fixtures; parse agent; dedup agent | data-parser-engineer | qa-engineer | AC5.1 to AC5.3, AC6.1, AC6.2 pass |
| M5 | Statement parser (PDF with password, CSV, XLSX) + reconcile agent | data-parser-engineer | backend-engineer | AC3.1 to AC3.3, AC8.2 pass |
| M6 | Classification: normaliser, rule engine (8 layers), ML model + eval, optional LLM adapter, review queue, user rules re-apply; validate agent | data-parser-engineer | ai-engineer | AC7.1 to AC7.5, AC8.1 pass; accuracy >= 95% |
| M7 | Recurring detection + notify agent (web push, SMTP) + alert rules | backend-engineer | qa-engineer | AC9.x, AC11.1, AC11.2 pass |
| M8 | Investments: CAS (casparser, cas2json fallback), Excel import with mapping, portfolio agent, SIP match | data-parser-engineer | backend-engineer | AC10.x pass |
| M9a | Arthashastra design system in code: NativeWind config from tokens, bundled fonts and icons, theme switch, component library (docs/11-UI-SPEC.md section 5), demo dataset | frontend-engineer | ux-designer | Component examples render light and dark; axe clean |
| M9b | Auth screens from Stitch (sign-in, create account, reset password) + gap screens A2 to A4, passkeys | frontend-engineer | security-engineer | Login with TOTP and passkey works end to end; ACS.2 passes |
| M9c | Tab screens from Stitch: Home, Activity, Recurring, Wealth with live data and listed fixes | frontend-engineer | qa-engineer | AC4.1, AC12.x pass; design QA baselines approved |
| M9d | Sources and security + gap screens S1 to S12, S14, web push | frontend-engineer | ux-designer | AC11.3, AC16.x pass; all phase 1 gap screens built |
| M10 | Android companion: permission onboarding, sender filter, history import, background sync, APK build and signing | mobile-engineer | security-engineer | AC2.1, AC2.3 pass on emulator (Maestro) |
| M11 | Hardening: rate limits, ZAP baseline, backups + restore test, perf tests, accessibility | security-engineer | devops-engineer, qa-engineer | All gates in 08-QA-PLAN.md green |
| M12 (phase 2) | Monthly insights + chat agent with SQL tools; Ask screen from Stitch (ask_agent_chat.html) replaces the Alerts tab; S15 report | ai-engineer | backend-engineer, frontend-engineer | AC13.1, AC14.1, AC14.2 pass |
| M13 (phase 2) | iPhone Shortcut endpoint + guide | backend-engineer | technical-writer | Shortcut forwards SMS end to end |

## Prompt template for each milestone

```
Milestone Mx: <name>.
Read CLAUDE.md, docs/10-BUILD-PLAN.md row Mx, and the docs it references.
Use subagent <lead> with support from <support>. Load skills: <skills>.
1. Write a short plan in docs/plans/Mx.md and wait for my OK.
2. Write tests for the acceptance criteria listed first.
3. Implement until tests pass.
4. Run make qa and fix all failures.
5. Ask code-reviewer to review; apply changes.
6. Update docs/progress.md and any spec that changed.
```

## Information the owner must provide

| Needed for | Item |
| --- | --- |
| M4 | List of banks and cards; 10+ real SMS samples per bank (anonymise names and numbers) |
| M5 | One statement per bank (can be anonymised) |
| M8 | One CAS per type (CAMS/KFin, NSDL or CDSL); Excel tracker column layout |
| M10 | Android phone model and Android version |
| M11 | VPS specs; domain or subdomain for the app |
