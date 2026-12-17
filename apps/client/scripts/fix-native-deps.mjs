// Two problems in react-native-libsodium 1.7.0 that stop the Android build:
// 1. its prebuilt libsodium (libsodium/build.tgz) is only unpacked by an install script that npm does not run here;
// 2. on Windows it passes NODE_MODULES_DIR with backslashes, which CMake reads as escape sequences.
// Run by `npm install` (postinstall) and safe to run again.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
let root;
try {
  root = path.dirname(require.resolve("react-native-libsodium/package.json"));
} catch {
  process.exit(0); // not installed: nothing to fix
}

const sodium = path.join(root, "libsodium");
if (!existsSync(path.join(sodium, "build")) && existsSync(path.join(sodium, "build.tgz"))) {
  execFileSync("tar", ["xzf", "build.tgz"], { cwd: sodium, stdio: "ignore" });
  console.log("react-native-libsodium: unpacked prebuilt libsodium");
}

const gradle = path.join(root, "android", "build.gradle");
const text = readFileSync(gradle, "utf8");
const from = '"-DNODE_MODULES_DIR=${nodeModules}"';
const to = '"-DNODE_MODULES_DIR=${nodeModules.replace(\'\\\\\', \'/\')}"';
if (text.includes(from)) {
  writeFileSync(gradle, text.replace(from, to));
  console.log("react-native-libsodium: forward slashes in NODE_MODULES_DIR");
}
