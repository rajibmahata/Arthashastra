# Google Play release

Requirements were checked on 22 December 2026. Google changes them often, so read the Console prompts too.

| File | Use |
| --- | --- |
| listing.md | Store listing text |
| data-safety.md | Data safety, financial features and other app content forms |
| sms-declaration.md | SMS permission declaration and review video |
| graphics/ | Icon 512, feature graphic 1024x500, phone screenshots (invented demo data). Order and alt text are in listing.md; made by `apps/client/scripts/play-graphics.mjs` |

## Build
```
export EXPO_PUBLIC_ADMIN_PUBLIC_KEY=<the admin recovery public key>
bash apps/client/scripts/build-android-play.sh
```
Output: `apps/client/android/app/build/outputs/bundle/release/app-release.aab`. The app targets Android 16 (API 36), the Play minimum from 31 August 2026.
Raise `android.versionCode` in `apps/client/app.json` before every upload, and add its short release note to `apps/client/public/release-notes/arthashastra-release-notes.json` (a test fails without it). Paste the same note in Play Console, and deploy the website so that phones can show it (decision 032).

The merged manifest is checked with `node scripts/check-android-manifest.mjs <merged AndroidManifest.xml>`; GitHub does this on every pull request that changes something native.

## Build on GitHub (optional)
The `android` workflow can build and sign the same bundle, so no Windows machine is needed. The repository is public, so set it up in this order:
1. Settings, Environments: create `play-store`. Under Required reviewers add yourself, and allow only the `main` branch. Without this, do not add the key.
2. In that environment add the secrets `ANDROID_KEYSTORE_BASE64` (`base64 -w0 arthashastra-release.jks`) and `ANDROID_KEYSTORE_PASSWORD`, and the variable `ADMIN_PUBLIC_KEY`.
3. Actions, android, Run workflow. Approve it, then download the bundle. It is kept for 7 days. Anyone signed in to GitHub can download it; it holds no secret.

Keeping the key only on your own machine is safer. Use this only if building there is a problem.

## Guide for testers
`apps/client/public/how-to-use.pdf` is served at https://arthashastras.com/how-to-use.pdf and linked from the front page, Help and About. Its pictures use made up data. Update it when the screens change.
When the app leaves the closed test, change the words "closed test" and "invited" and drop the Join the test link: `welcome.tsx`, `android-install.tsx` and `support.html`.

## Permissions
| Permission | Why |
| --- | --- |
| READ_SMS, RECEIVE_SMS | Bank messages, after the in-app disclosure. RECEIVE_SMS is asked only when background checks are turned on |
| POST_NOTIFICATIONS | Alerts. Asked on the Notifications page, not at the start |
| USE_BIOMETRIC, USE_FINGERPRINT | Unlock with a fingerprint |
| INTERNET, ACCESS_NETWORK_STATE | Encrypted sync |
| RECEIVE_BOOT_COMPLETED, WAKE_LOCK, FOREGROUND_SERVICE | The background check (WorkManager) |
| VIBRATE | Notifications |

Everything else is removed in `app.json` (`blockedPermissions`): 22 that libraries add for app icon badges, push messages and install tracking, which the app does not use.

## Steps in Play Console
1. Create the developer account (USD 25, once) and finish identity verification. A personal account is assumed. Google asks for an organization account for financial products (banking, loans, trading, funds, crypto). This app only tracks and budgets; if the Console or review says otherwise, an organization account is needed.
2. Deploy the server and web app first, so that `https://arthashastras.com/privacy.html`, `/terms.html`, `/support.html` and `/delete-account.html` are live. Read the terms page once: it is written in your name.
3. Create the app: name Arthashastra, package `in.rajiblabs.arthashastra`, free, category Finance.
4. **Choose the app signing key before the first upload.** In App integrity, choose to use your own key and upload a copy of `arthashastra-release.jks` with the tool Play shows (PEPK). Then Play installs and the APK from our site have the same signature, and one updates the other. If Google generates the key instead, people with the site APK must uninstall before installing from Play. This choice cannot be changed for the first releases.
5. Upload the AAB to **Internal testing** and add testers by email (up to 100). This is enough for the owner and first testers.
6. Fill App content with data-safety.md and sms-declaration.md, and the store listing with listing.md.
7. Production: a new personal account needs a **closed test with at least 12 testers opted in for 14 days in a row**, then an application for production access.

## Reviewer login
Set this up before closed testing or production.
1. Deploy, then create a new account with an address you control, such as a spare mailbox. Never use your own account.
2. Sign in once, add a few made up cash expenses, and let it sync.
3. In `infra/vps/vps.env` set `REVIEW_EMAIL` to that address and `REVIEW_CODE` to 16 random digits. Run the deploy again.
4. In Play Console, App access, give the email, the password and these words: "On the code screen, type the code below instead of an authenticator code."
5. After the review, delete that account from the app (this ends its sessions and passkeys), clear both settings and deploy again. Make a new one for the next review.

## Before you invite testers
- **New accounts.** Testers can only sign up with `ALLOW_SIGNUP=true` on the server.
- **Admin recovery key.** Replace the current weak pair and passphrase before real people use the app, then rebuild.
- **Real phone pass** of the store build (SMS, background checks, fingerprint).
