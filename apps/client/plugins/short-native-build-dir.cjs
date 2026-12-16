// Windows only problem: Ninja cannot open paths over 260 characters, and React Native's native build puts the
// full source path inside every object file path. Set ARTHA_CXX_DIR to a short folder (for example C:/a) to move
// the native build output there. Without it nothing changes.
const { withAppBuildGradle } = require("@expo/config-plugins");

module.exports = function withShortNativeBuildDir(config) {
  const dir = process.env.ARTHA_CXX_DIR;
  if (!dir) return config;
  return withAppBuildGradle(config, (c) => {
    const marker = "// artha-short-cxx";
    if (!c.modResults.contents.includes(marker)) {
      c.modResults.contents += `\n${marker}\nandroid.externalNativeBuild.cmake.buildStagingDirectory = file("${dir.replace(/\\/g, "/")}")\n`;
    }
    return c;
  });
};
