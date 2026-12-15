# ADR 003: First user is created by a CLI

> Superseded in part by the local-first design (docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md, ADR 007). Kept for history; check ADR 007 before relying on it.

Status: accepted (2026-12-09), amended in M1 (2026-12-10, see below)

## Context
`POST /auth/register` is disabled outside phase 3, yet phase 1 needs one user and phase 2 needs 3 to 5 testers.

## Decision
`python -m arthashastra.cli create-user` creates a user (run once per user on the server). It prints the TOTP setup and recovery codes once. `/auth/register` stays disabled until phase 3. The create-account screen of the PWA is used for step-by-step setup only after the CLI has issued an invite (detail in M1 plan).

## Consequences
No open registration endpoint in phases 1 and 2.

## Amendment (M1, 2026-12-10, owner approved plan M1 D1 and D2)

- The CLI creates the user completely. Email and password are prompted (never command-line arguments). The TOTP QR code, the setup key and 10 recovery codes are printed once to the terminal; log lines go to stderr and never contain them.
- There is no invite flow. `/auth/register` stays unimplemented until phase 3. The create-account screen (A3) is used in phase 1 to enrol a passkey after the first sign-in, not to create users.
- Password reset in M1: a recovery code through `POST /auth/password/reset`, or `python -m arthashastra.cli reset-password` on the server (signs out every session). Email reset codes (screen A4) arrive with SMTP in M7.
- `python -m arthashastra.cli revoke-access` (M1 review): for a lost or stolen device. Prompts for the email, deletes the passkeys and revokes every device and session of that user, and writes an `access_revoked` audit entry. Password and TOTP are unchanged; `reset-password` keeps its behaviour.
- Run on the server: `docker compose exec api python -m arthashastra.cli create-user`.
