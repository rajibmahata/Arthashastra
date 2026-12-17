const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require("nativewind/metro");
const path = require("node:path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");
const config = getDefaultConfig(projectRoot);
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, "node_modules"), path.resolve(workspaceRoot, "node_modules")];

// sql.js ships its WebAssembly as a file the web build serves itself (no CDN).
if (!config.resolver.assetExts.includes("wasm")) config.resolver.assetExts.push("wasm");

// libsodium-wrappers-sumo needs WebAssembly, which Hermes does not have. On the phone the same API comes from
// react-native-libsodium (native). The web build keeps the WebAssembly one.
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform !== "web" && moduleName === "libsodium-wrappers-sumo") {
    return (upstream ?? context.resolveRequest)(context, "react-native-libsodium", platform);
  }
  return (upstream ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = withNativeWind(config, { input: "./global.css" });
