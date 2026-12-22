# 014 Security review of 2026-12-22

Date: 2026-12-22 (CR-059). Scope: server, app, deployment files, and a look from outside at the live site.

## Found and fixed
| # | Risk | Finding | Fix |
| --- | --- | --- | --- |
| 1 | High | Signup does not prove who owns an email, yet any address in `ADMIN_EMAILS` became an admin when it signed up | Signup makes only the first admin. Others: `python -m arthashastra.cli make-admin` in the api container |
| 2 | High | The app accepted whatever password hashing cost the server named. A changed server could ask for almost none and guess the password from the `auth_key` | The app refuses less than its own setting (3 passes, 64 MB) and sends nothing |
| 3 | High | Replacing the admin recovery key had no effect on accounts that exist: their copy of the Data Key stayed sealed to the old key. docs/07 said devices re-seal; no code did | The app seals to its built in key at the next full sign in when that key changed |
| 4 | High | The web build on the VPS ran npm packages with the server keys, the SMTP password and the git hooks in reach | Hidden or read only in the build container |
| 5 | Medium | With a stolen access token, `/keys/password` and `DELETE /me` could be used to guess the password without limit | Same lockout and rate limit as sign in |
| 6 | Medium | The live proxy ran an old Caddyfile (no `no-store` or CSP on API answers): `git pull` replaces the file, a running container keeps the old one | `deploy.sh` starts caddy fresh; `check.sh post` fails when the header is missing |
| 7 | Medium | The app never locked itself | Locks after 5 minutes in the background (Android) or 15 idle minutes (web) |
| 8 | Medium | Screenshots, the app switcher and the lock screen could show amounts and payees | Android screens are blocked from capture; alerts are private on a locked phone |
| 9 | Medium | A passkey added by someone else survived a password recovery | A recovery removes passkeys |
| 10 | Medium | One account could fill the server disk | 256 MB of sync data (`SYNC_QUOTA_MB`), 50 devices and 20 wrapped keys per account |
| 11 | Low | Forgot password took longer for a real account, because it waited for the mail server | The mail goes out after the answer |
| 12 | Low | `status = disabled` was only checked for admins; the uvicorn access log held IP addresses and the recovery status token; containers had more rights than needed; deleting the account left the locked database file on the phone | Checked everywhere; access log off; capabilities dropped and the api root read only; file removed |
| 13 | Test | The CI browser test job could not fail (`pytest | tee` without `pipefail`) | `pipefail` |

## Known and kept
- Anyone who knows an email can lock that account by typing wrong passwords (15 minutes, doubling to 24 hours). Open sessions keep working.
- Changing the password leaves other sessions signed in (AC-K3). They can be ended on the Security page.
- `/process/classify` and `/ml/train` still see payee names while they answer, and `/process/sms` still exists for old app builds (decision 011, steps 4 and 5).
- Certificate pinning is optional and off unless the build sets `ARTHA_PIN_SHA256`.
