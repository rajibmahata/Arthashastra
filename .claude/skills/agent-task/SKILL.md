---
name: agent-task
description: Create or modify a stateless server processing step in Arthashastra (an endpoint under /process/*, /ml/train or /llm/proxy) that must keep nothing after the response.
---
# Add or change a stateless server processing step

1. Confirm the endpoint and contract in docs/04-API.md and the agent row in docs/05-AGENT-RUNTIME.md (server agents table).
2. Implement the work as a pure function in `services/arthashastra/<area>/` that takes in-memory inputs and returns a result object. No DB session, no file paths.
3. Files: read upload bytes into `BytesIO`; never `tempfile`, never write to disk. Passwords live in a local variable only and must not appear in exceptions.
4. The router calls the pure function and returns the result. The `NoPersistence` dependency (fails the request if a DB session is opened) and `NoBodyLogging` middleware must apply to the route.
5. Rules snapshot: accept the user rules from the request body; do not look anything up per user on the server.
6. LLM use only via `llm.proxy` with `LLM_ENABLED`, token cap and server-side masking check.
7. Tests: unit tests for the pure function with fixtures; API test; add the route to the stateless test (AC-P1) that asserts no new rows, no files in temp dirs and no input text in captured logs.
8. Update docs/04-API.md if the contract changed.
