# Runbook: recovery drill

Purpose: prove, with the **real** admin key, that a user who forgot their password can get their data back, and that nobody but the owner of the key could do it. Run it once before the first tester joins, then monthly on staging (docs/08).

What is already tested automatically with a throwaway key: `test_admin_recovery_flow`, `test_code_mode_recovery_never_reaches_the_admin` (server), `tools/recover/tests` (the offline tool) and the client interop test. The drill adds what no test can: the real key, the real laptop, a real email and a human check.

## Before you start
- A test account on the staging server, created in "Admin can help me recover" mode, with a few transactions on a device. Never use a real user.
- The admin private key file and its passphrase (offline laptop). The printed QR backup stays in the safe; open it only if the laptop copy fails, and write that down.
- The test device with the app, signed in.

## Steps
1. On the test device, sign out. Choose Forgot password, enter the email. Expect: an email code arrives (server needs SMTP; if it does not, note it, see Open items in progress.md).
2. Enter the code in the app. Expect: "waiting for approval". The request shows as pending in `/admin` (Recovery).
3. In the admin panel, approve after checking it is the test user. Expect: audit log lines for request, verify and approve.
4. Download `dk_by_admin.bin` for the request. On the admin laptop, offline:
   `arthashastra-recover recover --key admin_private.key --blob dk_by_admin.bin`
   Enter the passphrase. The tool prints the values the server needs (JSON) on screen output and a temporary password on the error stream. It never prints the Data Key. Tell the user the temporary password out of band (phone call, not the same email channel).
5. Give the JSON to Complete in the panel. Expect: the user gets the "recovery completed" email.
6. On the device, sign in with the temporary password and the authenticator code, then change the password when asked.
7. Check the data: the transactions from before are all there. This is the pass condition.

## Must hold (check each, write the result in docs/progress.md)
- The server never saw the password or the Data Key (look at the audit log and a database dump: only wrapped blobs).
- Without the passphrase the key file cannot be opened.
- Signing in with the temporary password forces a password change before anything else works.
- A user in "Only I can recover" mode cannot be recovered by this path (the panel offers nothing for them).
- Time taken, and anything that confused you.

## Replacing the admin recovery key
1. On the offline laptop: `arthashastra-recover keygen --out <new folder>` with a new, long passphrase that was never typed in a chat or an email.
2. Copy the new folder to two offline places. Do not delete the old key yet.
3. On the VPS set `EXPO_PUBLIC_ADMIN_PUBLIC_KEY` in `infra/vps/vps.env` to the new public key and run `sh infra/vps/deploy.sh`. Build the next Android app with the same value.
4. Every person in "Admin can help me recover" mode signs out and signs in once with password and code, on a web page or app that has the new key. That replaces their copy sealed to the old key. Unlocking is not enough.
5. Do the drill above with the test account and the new key. When everyone has signed in again, destroy the old key. Until then the old key still opens the accounts that have not.

## If it fails
Stop. Do not retry with a real user's data. Keep the request id and the audit lines, and note which step failed.
