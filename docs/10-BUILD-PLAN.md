# 10 - Build Plan for Claude Code (local-first)

Build in order. One milestone per branch. Each milestone ends with `make qa` green, a code-reviewer approval and an entry in docs/progress.md.

| # | Milestone | Lead subagent | Support | Done when |
| --- | --- | --- | --- | --- |
| M0 | Repo scaffold: apps/client, packages/core, services/arthashastra, tools/recover; Docker Compose (caddy, web, api, postgres, backup); Makefile; CI | devops-engineer | solution-architect | `make dev` starts; /health green; empty test suites run in CI for Python and TypeScript |
| M1 | Crypto core in TypeScript and Python: Argon2id split, DK wrap/unwrap, record encryption, admin seal; shared test vectors; `arthashastra-recover` CLI (keygen, unseal, re-wrap) | security-engineer | client-core-engineer | Test vectors pass on both sides; CLI recovers a test DK |
| M2 | Server: accounts, signup/prelogin/login, TOTP, passkeys, wrapped keys, devices, password change, recovery request + admin endpoints, audit; server schema with no financial columns | backend-engineer | security-engineer, database-engineer | AC-K1 to AC-K6 pass |
| M3 | Device database (packages/core/db) on expo-sqlite + SQLCipher and sql.js; seed reference data; sync engine (outbox, push, pull, HLC, tombstones, snapshots) + server /sync/* | client-core-engineer | database-engineer | AC-S1 to AC-S4 pass with two simulated devices |
| M4 | SMS: Android capture + filter; server /process/sms with bank templates and short codes (golden fixtures); device dedup | data-parser-engineer | mobile-engineer, client-core-engineer | AC2.x, AC5.x, AC6.x pass; stateless test passes |
| M5 | Statements: /process/statement (PDF with password, CSV, XLSX); device reconcile agent | data-parser-engineer | client-core-engineer | AC3.x, AC8.2 pass |
| M6 | Classification: server rule engine with rules snapshot, /process/classify, /ml/train; device ML inference, label agent, review queue, user rules re-apply | data-parser-engineer | ai-engineer, client-core-engineer | AC7.x pass; accuracy >= 95% |
| M7 | Device agents: validate, recurring, alerts with Android background task and local notifications | client-core-engineer | mobile-engineer, qa-engineer | AC8.1, AC9.x, AC11.x pass |
| M8 | Investments: /process/cas, /process/excel; device portfolio agent, SIP match | data-parser-engineer | client-core-engineer | AC10.x pass |
| M9a | Design system in code: NativeWind tokens, bundled fonts and icons, components, demo dataset | frontend-engineer | ux-designer | Components render light and dark; axe clean |
| M9b | Auth screens from Stitch + gap screens: 2FA, recovery choice at signup, forgot password flow, temporary password change, unlock (password / biometric) | frontend-engineer | security-engineer | AC-K1 to AC-K6 pass in E2E |
| M9c | Tab screens from Stitch on local data: Home, Activity, Recurring, Wealth | frontend-engineer | client-core-engineer | AC4.1, AC12.x pass; design baselines approved |
| M9d | Sources and settings + gap screens incl. devices list, sync status, export/backup file, admin panel (/admin/recovery) | frontend-engineer | ux-designer | AC11.3, AC16.x, AC-R1 pass |
| M10 | Android packaging: SQLCipher, Keystore unlock, background task, certificate pinning, signed APK, limited-distribution registration | mobile-engineer | security-engineer | AC2.1, AC2.3 on emulator; APK installs from Sources page |
| M11 | Hardening: stateless and schema tests, rate limits, ZAP, server backups + restore test, device export/import test, recovery drill with the real admin key, performance, accessibility | security-engineer | devops-engineer, qa-engineer | All gates green; recovery drill documented |
| M12 (phase 2) | Monthly insights + chat (device SQL tools, /llm/proxy); Ask screen | ai-engineer | client-core-engineer, frontend-engineer | AC13.1, AC14.x pass |
| M13 (phase 2) | iPhone Shortcut: forwards SMS text to /process/sms with a device token; result queued for the user devices via encrypted sync (device public key) | backend-engineer | security-engineer | End-to-end forward works without the server storing readable data |

## Prompt template for each milestone

```
Milestone Mx: <name>.
Read CLAUDE.md, docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md, docs/10-BUILD-PLAN.md row Mx, and the docs it references.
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
| M1 | Confirm Argon2id memory setting acceptable on your phone (default 64 MB) |
| M4 | Banks and cards; 10+ anonymised SMS per bank |
| M5 | One statement per bank (anonymised) |
| M8 | One CAS per type; Excel tracker column layout |
| M10 | Android phone model and version |
| M11 | VPS specs, subdomain, a safe offline place for the admin recovery key (two copies) |
