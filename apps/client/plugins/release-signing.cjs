// Signs the release APK with our own key instead of the debug key. The key file and its password live outside
// the repo and are passed by environment variables at build time (see docs/runbooks/android-release.md).
// Without ARTHA_KEYSTORE nothing changes and the build stays signed with the debug key.
const { withAppBuildGradle } = require("@expo/config-plugins");

module.exports = function withReleaseSigning(config) {
  if (!process.env.ARTHA_KEYSTORE) return config;
  return withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents;
    if (g.includes("// artha-release-signing")) return c;
    g = g.replace(
      "signingConfigs {",
      `signingConfigs {
        // artha-release-signing
        release {
            storeFile file(System.getenv("ARTHA_KEYSTORE"))
            storePassword System.getenv("ARTHA_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ARTHA_KEY_ALIAS") ?: "arthashastra"
            keyPassword System.getenv("ARTHA_KEYSTORE_PASSWORD")
        }`,
    );
    g = g.replace(/(release \{\s*\/\/ Caution![^\n]*\n[^\n]*\n\s*)signingConfig signingConfigs\.debug/, "$1signingConfig signingConfigs.release");
    c.modResults.contents = g;
    return c;
  });
};
