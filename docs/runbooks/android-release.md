# Android release build

The Android app is shared as a signed APK from our own site (not Google Play). It is signed with our own key.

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
The server address and the admin public key are built into the app, so set both to the real values. Output: `apps/client/android/app/build/outputs/apk/release/app-release.apk` and a `.sha256` file. Copy both to `infra/web-dist/downloads/` as `arthashastra.apk` and `arthashastra.apk.sha256`. The Android install page shows that fingerprint.

`ABIS=arm64-v8a` builds for phones only (smaller, faster). The default also builds x86_64 for the emulator.

## Check before you share it
1. The build script prints the signer certificate (`CN=Arthashastra`); it must not say "Android Debug".
2. Install on a phone, sign up, allow SMS, send yourself a test bank style message, see it in Activity.
3. Turn on fingerprint unlock, close the app fully, open it, unlock with the fingerprint.

## Updates
Raise `versionCode` in `app.json` (`android.versionCode`) for every release, build, replace the APK and the `.sha256`.
