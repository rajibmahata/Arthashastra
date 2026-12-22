# Google Play release

Requirements were checked on 22 December 2026. Google changes them often, so read the Console prompts too.

| File | Use |
| --- | --- |
| listing.md | Store listing text |
| data-safety.md | Data safety, financial features and other app content forms |
| sms-declaration.md | SMS permission declaration and review video |
| graphics/ | Icon 512, feature graphic 1024x500, phone screenshots (invented demo data) |

## Build
```
export EXPO_PUBLIC_ADMIN_PUBLIC_KEY=<the admin recovery public key>
bash apps/client/scripts/build-android-play.sh
```
Output: `apps/client/android/app/build/outputs/bundle/release/app-release.aab`. The app targets Android 16 (API 36), the Play minimum from 31 August 2026.
Raise `android.versionCode` in `apps/client/app.json` before every upload.

## Steps in Play Console
1. Create the developer account (USD 25, once) and finish identity verification. A personal account is assumed. Google asks for an organization account for financial products (banking, loans, trading, funds, crypto). This app only tracks and budgets; if the Console or review says otherwise, an organization account is needed.
2. Deploy the web app first, so that `https://arthashastra.learnzzy.com/privacy.html` and `/delete-account.html` are live.
3. Create the app: name Arthashastra, package `in.rajiblabs.arthashastra`, free, category Finance.
4. **Choose the app signing key before the first upload.** In App integrity, choose to use your own key and upload a copy of `arthashastra-release.jks` with the tool Play shows (PEPK). Then Play installs and the APK from our site have the same signature, and one updates the other. If Google generates the key instead, people with the site APK must uninstall before installing from Play. This choice cannot be changed for the first releases.
5. Upload the AAB to **Internal testing** and add testers by email (up to 100). This is enough for the owner and first testers.
6. Fill App content with data-safety.md and sms-declaration.md, and the store listing with listing.md.
7. Production: a new personal account needs a **closed test with at least 12 testers opted in for 14 days in a row**, then an application for production access.

## Before closed testing or production (open items)
- **Reviewer login.** Google reviewers need a sign in that works every time. Sign in needs a two step code today, which a reviewer cannot produce. A demo account without that step, or another agreed way, is needed.
- **New accounts.** The server has `ALLOW_SIGNUP` off by default. Testers need it on, or accounts made for them.
- **Real phone pass** of the store build (SMS, background checks, fingerprint).
