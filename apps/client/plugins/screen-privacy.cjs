// Screenshots, screen recording and the app switcher preview show a blank screen: they would hold balances and payees.
//
//   ARTHA_ALLOW_SCREENSHOTS=1   (test builds only, for example to report a screen problem or to make store pictures)
const { withMainActivity } = require("@expo/config-plugins");

const FLAG = "window.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)";

/** Puts the flag right before super.onCreate, so no frame is drawn without it. Throws if Expo changes the template. */
function secure(source) {
  if (source.includes("FLAG_SECURE")) return source;
  const call = /^([ \t]*)super\.onCreate\(/m;
  if (!call.test(source)) throw new Error("screen-privacy: super.onCreate not found in MainActivity");
  return source.replace(call, (line, indent) => `${indent}${FLAG}\n${line}`);
}

module.exports = function withScreenPrivacy(config) {
  if (process.env.ARTHA_ALLOW_SCREENSHOTS === "1") return config;
  return withMainActivity(config, (c) => {
    c.modResults.contents = secure(c.modResults.contents);
    return c;
  });
};
module.exports.secure = secure;
