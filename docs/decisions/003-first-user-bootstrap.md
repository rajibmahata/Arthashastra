# ADR 003: First user is created by a CLI

Status: accepted (2026-12-09)

## Context
`POST /auth/register` is disabled outside phase 3, yet phase 1 needs one user and phase 2 needs 3 to 5 testers.

## Decision
`python -m arthashastra.cli create-user` creates a user (run once per user on the server). It prints the TOTP setup and recovery codes once. `/auth/register` stays disabled until phase 3. The create-account screen of the PWA is used for step-by-step setup only after the CLI has issued an invite (detail in M1 plan).

## Consequences
No open registration endpoint in phases 1 and 2.
