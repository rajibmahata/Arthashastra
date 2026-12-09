---
name: fastapi-endpoint
description: Add or change a Arthashastra FastAPI endpoint following project conventions for auth, validation, errors, pagination and tests.
---
# Add or change an endpoint

1. Confirm the contract in docs/04-API.md; update it first if new.
2. Router in `services/arthashastra/api/routers/<area>.py`; Pydantic v2 request/response models in `api/schemas/<area>.py`. Money fields are `int` paise named `*_paise`.
3. Dependencies: `current_user` (requires completed 2FA), `db_session`, and `device_token` for ingest routes only.
4. Never return decrypted PII except to the owner on endpoints that need it; mask by default (xx1234).
5. Long work (parsing, re-apply rules) enqueues an agent and returns 202 with a resource id.
6. Errors as problem+json; 404 for other users data (never 403, to avoid leaking existence).
7. Pagination: `?cursor=&limit=` (max 200).
8. Rate limit with slowapi decorators where docs/04-API.md says so.
9. Tests: unit for service logic, API test with httpx AsyncClient, and the endpoint covered by the schemathesis contract run. Include auth-negative tests.
10. Write an audit_log entry for exports, deletes, rule and label changes.
