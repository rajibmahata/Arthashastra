#!/usr/bin/env bash
# Builds the signed Android App Bundle (.aab) for Google Play, on Windows with Git Bash.
# Same tools and signing key as build-android-release.sh. See docs/play-store/README.md.
set -euo pipefail
cd "$(dirname "$0")/.."
export JAVA_HOME="${JAVA_HOME:-F:\\android\\jdk\\jdk-17.0.21.1+2}"
export ANDROID_HOME="${ANDROID_HOME:-F:\\android\\sdk}"
export GRADLE_USER_HOME="${GRADLE_USER_HOME:-F:\\android\\gradle}"
export TEMP="${TEMP_BUILD:-F:\\tmp}" TMP="${TEMP_BUILD:-F:\\tmp}"
export ARTHA_CXX_DIR="${ARTHA_CXX_DIR:-C:/a}"
export ARTHA_KEYSTORE="${ARTHA_KEYSTORE:-F:\\android\\keys\\arthashastra-release.jks}"
export ARTHA_KEYSTORE_PASSWORD="${ARTHA_KEYSTORE_PASSWORD:-$(cat /f/android/keys/arthashastra-release.password.txt)}"
export ARTHA_KEY_ALIAS="${ARTHA_KEY_ALIAS:-arthashastra}"
export PATH="/f/android/sdk/cmake/3.22.1/bin:$PATH"
export EXPO_PUBLIC_API_URL="${EXPO_PUBLIC_API_URL:-https://arthashastras.com}"
: "${EXPO_PUBLIC_ADMIN_PUBLIC_KEY:?set EXPO_PUBLIC_ADMIN_PUBLIC_KEY to the admin recovery public key}"
[[ "$EXPO_PUBLIC_API_URL" == https://* ]] || { echo "A store build needs an https server address" >&2; exit 1; }
# A store build never allows plain HTTP, shows demo data or the component gallery.
unset ARTHA_DEV_CLEARTEXT EXPO_PUBLIC_DEMO EXPO_PUBLIC_GALLERY
npx expo prebuild --platform android --clean --no-install
cd android
./gradlew.bat bundleRelease -PreactNativeArchitectures="${ABIS:-arm64-v8a,armeabi-v7a,x86_64}" --max-workers=2
AAB=app/build/outputs/bundle/release/app-release.aab
CERT="$("$JAVA_HOME/bin/keytool.exe" -printcert -jarfile "$AAB")"
echo "$CERT" | grep -E "Owner|SHA256"
if echo "$CERT" | grep -q "Android Debug"; then
  echo "The bundle is signed with the debug key. Do not upload it." >&2
  exit 1
fi
node -p 'const e = require("./../app.json").expo; `Built ${e.version} (versionCode ${e.android.versionCode})`'
echo "Release note for Play Console:"
node -p 'require("./../public/release-notes/arthashastra-release-notes.json")[require("./../app.json").expo.android.versionCode].note'
echo "Upload: $PWD/$AAB"
