# Android release build

The Android app is shared as a signed APK from our own site, signed with our own key. For Google Play (an app bundle), see [docs/play-store/README.md](../play-store/README.md).

## The signing key
- Created once with `keytool` (RSA 4096, valid 25 years, alias `arthashastra`).
- Lives outside the repo: `F:\android\keys\arthashastra-release.jks`, with its password in `arthashastra-release.password.txt` next to it.
- **Back both files up in two offline places.** If the key is lost, phones will refuse every later update and people must uninstall first (their data syncs from the server, but unsynced data on the phone is lost).
- Never commit the key or the password. They are outside the repo, so a normal commit cannot include them.

## Build
Needs Windows, Git Bash, JDK 17, the Android SDK (NDK 27, CMake 3.22 with Ninja 1.12 or newer), 10 GB free on the drive Gradle uses, and Docker and the emulator switched off (memory).

```
export EXPO_PUBLIC_API_URL=https://your-server-address
export EXPO_PUBLIC_ADMIN_PUBLIC_KEY=<the admin recovery public key>
bash apps/client/scripts/build-android-release.sh
```
The server address and the admin public key are built into the app, so set both to the real values. Output: `apps/client/android/app/build/outputs/apk/release/app-release.apk`, a `.sha256` file, and a `.version` file (shown on the front page). Copy all three to `infra/web-dist/downloads/` as `arthashastra.apk`, `arthashastra.apk.sha256` and `arthashastra.apk.version`. The Android install page shows that fingerprint.

`ABIS=arm64-v8a` builds for phones only (smaller, faster). The default also builds x86_64 for the emulator.

Screenshots are blocked in the app (CR-059). For a test build that allows them, for example to report a screen problem, add `ARTHA_ALLOW_SCREENSHOTS=1`. Never publish that build.

## Test build over a USB cable (no server address needed)
For trying the app on a phone before there is a public server. **Never share this build**: it allows plain HTTP to `localhost`.
1. Start a database and the API on the computer (port 8765), with `ALLOW_SIGNUP=true`.
2. Build: `EXPO_PUBLIC_API_URL=http://localhost:8765 ARTHA_DEV_CLEARTEXT=1 ABIS=arm64-v8a bash apps/client/scripts/build-android-release.sh`
3. Turn on USB debugging on the phone (Developer options) and accept the prompt.
4. `adb reverse tcp:8765 tcp:8765`, then `adb install -r app-release.apk`. Redo the `adb reverse` after reconnecting the cable.
Limit: the sign-in cookie is `Secure`, so after a full app restart the session does not refresh over HTTP. A build against an HTTPS server does not have this limit. A phone that refuses a hand-copied file ("App not installed") usually installs fine this way.

## Google Play Protect blocks the install ("App blocked to protect your device")
Seen on 2026-12-20 on the owner phone. This is Google enhanced fraud protection, live on Android phones in India with Google Play services. It blocks
any app that declares `READ_SMS`, `RECEIVE_SMS`, a notification listener or an accessibility service when it is installed from a browser, a chat
app or a file manager. It looks only at those permissions and the install source, not at what the app does, so no code change can pass it while
the app reads SMS. There is no Install anyway button, and signing with our own key does not change it.

What works:
1. **USB cable (adb)**: `adb install -r arthashastra.apk` from a computer, as in the test build section above. The check covers internet
   sideloading sources, not adb. Best for the owner and the 3 to 5 testers.
2. **Google Play internal or closed testing**: an install from the Play Store is not sideloaded. Needs a Play developer account, an AAB build,
   and the SMS and Call Log permissions declaration form (the "SMS based money management" exception fits). Plan this before the public beta.
3. Do not ask anyone to turn Play Protect off: it protects the whole phone, and it is the wrong habit to teach users of a finance app.

A build without SMS permissions (statement and manual entry only) would install from the browser. It is not built; it is an option if testers
cannot use a cable.

## App icon
`apps/client/scripts/make-icons.mjs` draws the icon (a rupee sign in a ring on the app teal) as SVG and renders the PNGs in `apps/client/assets/` with headless Chrome. Run `node scripts/make-icons.mjs` after changing it, then rebuild (icons are native resources, so a JS-only rebuild will not pick them up). Files: `icon.png`, `adaptive-foreground.png` and `adaptive-monochrome.png` (Android adaptive and themed icons), `favicon.png`, `splash-icon.png`.

## Check before you share it
1. The build script prints the signer certificate (`CN=Arthashastra`); it must not say "Android Debug".
2. Install on a phone, sign up, allow SMS, send yourself a test bank style message, see it in Activity.
3. Turn on fingerprint unlock, close the app fully, open it, unlock with the fingerprint.

## Updates
Raise `versionCode` in `app.json` (`android.versionCode`) and add a release note (see docs/play-store/README.md) for every release, build, replace the APK and the `.sha256`.
