# ADR 002: M1 owns the auth and security tables, M2 the rest

> Superseded in part by the local-first design (docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md, ADR 007). Kept for history; check ADR 007 before relying on it.

Status: accepted (2026-12-09)

## Context
M1 acceptance (ACS.1, ACS.2, AC1.2) needs users, credentials and the audit log, but the build plan puts the data model in M2.

## Decision
M1 creates users, webauthn_credentials, audit_log, devices, sessions (refresh tokens), recovery_codes and the per-user wrapped data key, with its own Alembic migration. M2 adds the remaining tables from docs/03-DATA-MODEL.md and the seeds. Docs/03 is updated with the new tables in M1.

## Consequences
The schema scan test (ACS.1) starts in M1 and grows in M2.
