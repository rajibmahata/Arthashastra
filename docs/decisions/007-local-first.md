# ADR 007: Local-first storage, stateless server

Status: accepted (owner, 2026-12-15)

## Context
M1 to M6 were built with the server holding the data, encrypted with a key the server wraps. The owner chose a stricter model: the server must not be able to read financial data (CLAUDE.md rule 1, docs/12).

## Decision
- Financial data lives on devices; the server keeps accounts, wrapped keys, ciphertext sync records, recovery requests and audit only.
- Parsing, classification, ML training and the LLM proxy are stateless `/process/*`, `/ml/train`, `/llm/proxy` endpoints.
- Dedup, validation, recurring, portfolio, alerts and insights are device agents in `packages/core`.

## What is reused from M1 to M6
Parsers (`parsers/sms`, `parsers/statements`, `parsers/files.py`), the classify engine and the masking code move behind stateless endpoints in M4 to M6. Argon2 and TOTP code from M1 is adapted in M2.

## What goes
Server tables for transactions, counterparties, rules, payment IDs, ml_models, alerts and the like, the Procrastinate worker and the server-side agents. Removed in M2, with a schema test that no financial column exists (AC-P2). Until then the repo holds both designs.

## Consequences
Lost password plus lost admin key means lost data. Admin recovery means the admin can read data of users in that mode. The server serves the web app code, so a compromised server could serve a hostile PWA; the Android app does not have that exposure.
