# Plan M9b - Auth screens and device key flows

Lead: frontend-engineer. Support: security-engineer. Branch: `m9b-auth-screens` (off M9a).
Done when (docs/10): AC-K1 to AC-K6 pass in E2E.

## What is built

| Where | What |
| --- | --- |
| `packages/core/src/auth` | `api.ts` (typed /auth, /keys, /recovery client, same field names as the server schemas), `service.ts` (signUp, beginLogin, finishLogin, unlockWithPassword, changePassword, recoverWithCode, explain), `recovery-code.ts` (24 words, typo check, confirm positions), `password.ts` (10 character rule) |
| `apps/client/app/(auth)` | sign-in (Stitch layout), two-factor (A2), create-account (step 1), recovery-choice (K1: admin or 24 words, show, confirm 3 words), setup-2fa (A3: QR, key, sign in recovery codes), reset-password (K3: email, code, waiting for admin, or 24 words and new password), unlock (K2) |
| `apps/client/app` | change-password (also the forced change after a temporary password), placeholder home, `_layout` with a gate that sends each state to the right screen |
| `apps/client/lib` | auth context, vault store (localStorage on web, SecureStore on Android), config |
| Tests | vitest `auth.test.ts` (fake server, 19 tests), `interop.test.ts` (the same code against the real API, run by `test_client_interop.py`), Playwright `e2e/auth.mjs` (real Chrome against the real API serving the web build, run by `test_web_auth_e2e.py`, with axe on every screen) |

## Decisions (flagged)

| # | Decision | Why |
| --- | --- | --- |
| D1 | The recovery code is a BIP-39 phrase of 24 words (`@scure/bip39`, pure JS). Its 32 bytes are the key that locks the DK as `dk_by_code` | Words are easy to copy by hand and the checksum catches a typo before anything is sent |
| D2 | The words are shown and confirmed (3 positions) before the server is called | Otherwise stopping halfway leaves a locked-out account with a recovery code nobody saw |
| D3 | The admin public key comes from `EXPO_PUBLIC_ADMIN_PUBLIC_KEY` at build time. If it is empty, the admin option is disabled | There is no endpoint that serves it. The key in the e2e build is a throwaway |
| D4 | Passkey sign in (WebAuthn) is not on the sign in screen yet. Biometric unlock is off until Android (M10) | Passkeys belong with Security settings in M9d. AC-K7 needs a device |
| D5 | The optional mobile number on the Stitch create-account screen is left out | The server must not hold it, and nothing on the device uses it yet |
| D6 | Unlock is offline (the vault is ciphertext plus salt). A refresh cookie is tried afterwards for a token | The app must open without a network |
| D7 | Sign out clears the vault. Wiping the local database waits for M10 | The device database is not wired to the UI yet |
| D8 | Create-account says "Continue" and sign-in says "Sign in"; both go on to further steps | Matches the Stitch labels and the fix list in docs/11 |

## Design QA against the Stitch references

Sign in follows `sign_in_biometric_unlock.png`: logo tile, "Welcome back", biometric card (hidden until M10) over a divider, Forgot password above the password field, footer with Create account and the encryption line. Deviations: field label is "Email" (the design says "Email or mobile", but only email is supported), the real email in the mock is replaced by a placeholder, and the app name is Arthashastra. Create-account and reset-password keep the Stitch components and copy rules but add the missing steps (recovery choice, authenticator setup, code and new password). The owner approves the first baseline.

## Not verified

- Android: nothing ran on a device. SecureStore and biometrics are untested.
- AC-K4 in the browser: the admin approving and the offline tool are covered by the server tests and by a crypto-level test here (the tool step is simulated), not clicked through in a browser. The waiting screen is shown in the e2e.
- AC-K6: rate limits and the fake salts are server tests plus a stable prelogin check in the interop test, not driven through the UI (limits are off in tests).
- Passkeys (see D4).
- `npm audit` still lists the Expo tooling advisories from M9a.
