import type { Biometrics } from "./biometrics-types";

/** The web build has no Keystore: biometric unlock is Android only. */
export const biometrics: Biometrics = {
  async supported() {
    return false;
  },
  async enabled() {
    return false;
  },
  async enable() {
    return false;
  },
  async unlock() {
    return null;
  },
  async disable() {},
};
