#!/usr/bin/env bash
# Builds the signed release APK (arm64 for phones, x86_64 for the emulator) on Windows with Git Bash.
# Needs: JDK 17, the Android SDK with NDK 27 and CMake 3.22 (Ninja 1.12 or newer in its bin folder),
# and the signing key. Paths below are the ones used on the owner machine; override with environment variables.
# The key and its password are NOT in the repo (docs/runbooks/android-release.md).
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
: "${EXPO_PUBLIC_API_URL:?set EXPO_PUBLIC_API_URL to the https address of your server}"
npx expo prebuild --platform android --no-install
cd android
./gradlew.bat assembleRelease -PreactNativeArchitectures="${ABIS:-arm64-v8a,x86_64}" --max-workers=2
APK=app/build/outputs/apk/release/app-release.apk
"$JAVA_HOME/bin/java.exe" -jar "$ANDROID_HOME\\build-tools\\37.0.0\\lib\\apksigner.jar" verify --print-certs "$APK" | grep -E "DN|SHA-256"
sha256sum "$APK" | tee "$APK.sha256"
# Shown on the front page next to the download
node -p 'const e = require("./../app.json").expo; `${e.version} (build ${e.android.versionCode})`' > "$APK.version"
