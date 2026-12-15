# ADR 004: Sessions, second factor and passkeys

> Superseded in part by the local-first design (docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md, ADR 007). Kept for history; check ADR 007 before relying on it.

Status: accepted (plan M1 D3 to D7, owner approved 2026-12-10)

## Context
Phase 1 has one user, phase 2 adds 3 to 5 testers. The API runs 2 uvicorn workers behind Caddy. The PWA needs short-lived access, a way to stay signed in, and a passkey option that matches the "Unlock with Biometrics" design. The Android companion needs a credential that cannot read data.

## Decision
- **Two steps for passwords.** `POST /auth/login` checks argon2id and returns a 5 minute pending token (own JWT audience) that only `POST /auth/totp/verify` accepts. The second step takes a TOTP code (one step of drift; `users.totp_last_step` blocks reuse) or a single-use recovery code (HMAC stored).
- **Passkeys sign in alone.** WebAuthn with resident key and user verification required counts as two factors (D3). Challenges travel in a signed 5 minute token instead of server state, so any worker can verify. A challenge issued before the credential was last used is refused, which blocks replay of a captured assertion. RP ID and origin come from settings (D7): a domain change means enrolling passkeys again.
- **Sessions.** One `sessions` row per sign-in. Access JWT (HS256, `jwt_key`, 15 minutes) carries the session id and every request checks the session is active, so logout and revoke work at once. The refresh token (`<session id>.<random>`) lives in an httpOnly, Secure, SameSite=Strict cookie limited to `/api/v1/auth`, rotates on every use, and only its HMAC is stored. Presenting the previous refresh token revokes the session (theft signal). Absolute lifetime 30 days.
- **Separate signing key** `jwt_key` (D4), so it can be rotated (signing everyone out) without touching encrypted data.
- **Brute force.** slowapi 5/min per IP on login, second step, passkey sign-in and reset (D5). Because slowapi counters are per process and reset on restart, the durable control is a lockout on the user row: 5 failed password or second-factor attempts lock the account for 15 minutes, doubling with each further lockout up to 24 hours (`users.lockout_count`, migration 0003). Only a full sign-in (both factors, or a passkey) resets the escalation; a password reset unlocks but keeps the count. Unknown email, wrong password and locked account return the same response after the same argon2 work.
- **argon2 off the event loop.** Hash, verify and the dummy verify run in worker threads (`anyio.to_thread.run_sync`) with at most 2 at a time per process (`CapacityLimiter(2)`, 64 MiB each). Login verifies without the users row lock, then locks and re-reads the row to decide lock state and count the failure, so concurrent failures are all counted; if the password changed meanwhile, the attempt fails.
- **Fresh sign-in for sensitive changes.** Passkey enrol and device add need a session signed in during the last 5 minutes; refresh does not renew this. Otherwise 403 `urn:arthashastra:problem:reauth-required`. This limits what a stolen access or refresh token can add.
- **Lost device.** `cli revoke-access` deletes the passkeys and revokes every device and session of a user.
- **Real client IP.** uvicorn trusts X-Forwarded-For only from the Caddy container, which has a fixed address on the internal network (D6).
- **Device tokens** (`dev_` + random, HMAC stored) are accepted only by the `device_principal` dependency used by ingest routes; every other route refuses them.

## Consequences
- **Accepted for M1: email-only lockout denial of service.** Anyone who knows the email can lock password sign-in by sending wrong passwords, and the escalation makes the lock longer (up to 24 hours). Accepted for phases 1 and 2 because the emails are not public, a passkey still signs in during a lockout, and `cli reset-password` on the server unlocks. Revisit before phase 3 (options: per-IP plus per-account limits, unlock by email link).
- Concurrent use is tested: one TOTP code, one recovery code and one refresh token each succeed exactly once under parallel requests (row locks).
- Two browser tabs refreshing at the same moment can trip reuse detection and sign the user out; the PWA must serialise refresh calls (M9b).
- Only the previous refresh token is remembered: an older stolen token is refused but does not revoke the session.
- The software authenticator in the tests proves the server side only; real devices are checked in M9b.
- Rotating `jwt_key` signs everyone out; rotating MASTER_KEY needs a re-wrap run (function exists, runner pending).
