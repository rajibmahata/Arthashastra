# ADR 001: Uploads are parsed in the API process, in memory

> Superseded in part by the local-first design (docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md, ADR 007). Kept for history; check ADR 007 before relying on it.

Status: accepted (owner chose defaults, 2026-12-09)

## Context
Statement and CAS bytes must never be persisted and passwords must never be stored (CLAUDE.md rule 2, docs/07). Agents run in a separate worker container and take ids only (docs/05). A worker cannot receive in-memory bytes or a password through an id.

## Decision
Statement, CAS and Excel uploads are parsed inside the API request or a background task of the same process, from memory. Only results (transactions, holdings, upload status) are written to the database, in one transaction together with the id-only jobs they enqueue (dedup, reconcile, portfolio). The API memory limit is revisited in M5 and M8 with measurements.

## Consequences
- No upload bytes or passwords on disk, in the queue or in the worker.
- Large PDFs load the API container, not the worker.
- docs/05 runtime rule 1 carries an explicit exception.
