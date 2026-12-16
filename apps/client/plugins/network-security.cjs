// Android network security: HTTPS only, and optional certificate pinning for the production API.
//
//   ARTHA_API_DOMAIN=app.example.com
//   ARTHA_PIN_SHA256=base64pin1,base64pin2     (SPKI pins: the live key and a backup key, 2 are required)
//   ARTHA_PIN_EXPIRES=2027-12-31               (pins stop being enforced after this date, so a forgotten renewal cannot lock people out)
//
//   ARTHA_DEV_CLEARTEXT=1                      (test builds only: allows plain HTTP to the emulator host 10.0.2.2 and localhost)
//
// Without ARTHA_PIN_SHA256 the app still refuses plain HTTP; it just does not pin.
const { withAndroidManifest, withDangerousMod } = require("@expo/config-plugins");
const fs = require("fs");
const path = require("path");

function xml({ domain, pins, expires, dev = false }) {
  const pinSet = pins.length
    ? `<pin-set expiration="${expires}">${pins.map((p) => `<pin digest="SHA-256">${p}</pin>`).join("")}</pin-set>`
    : "";
  const domainConfig = domain
    ? `<domain-config cleartextTrafficPermitted="false"><domain includeSubdomains="false">${domain}</domain>${pinSet}</domain-config>`
    : "";
  const devConfig = dev ? `<domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">10.0.2.2</domain><domain includeSubdomains="false">localhost</domain></domain-config>` : "";
  return `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false"><trust-anchors><certificates src="system" /></trust-anchors></base-config>
  ${domainConfig}
  ${devConfig}
</network-security-config>
`;
}

module.exports = function withNetworkSecurity(config) {
  const domain = process.env.ARTHA_API_DOMAIN || "";
  const pins = (process.env.ARTHA_PIN_SHA256 || "").split(",").map((s) => s.trim()).filter(Boolean);
  const expires = process.env.ARTHA_PIN_EXPIRES || "";
  if (pins.length === 1) throw new Error("Pin two keys (the live one and a backup), or none");
  if (pins.length > 0 && (!domain || !/^\d{4}-\d{2}-\d{2}$/.test(expires))) throw new Error("ARTHA_PIN_SHA256 needs ARTHA_API_DOMAIN and ARTHA_PIN_EXPIRES (YYYY-MM-DD)");
  config = withDangerousMod(config, [
    "android",
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, "app", "src", "main", "res", "xml");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "network_security_config.xml"), xml({ domain, pins, expires, dev: process.env.ARTHA_DEV_CLEARTEXT === "1" }));
      return c;
    },
  ]);
  return withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application[0];
    app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    return c;
  });
};
module.exports.xml = xml;
