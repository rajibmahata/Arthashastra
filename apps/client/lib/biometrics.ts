/** Biometric unlock arrives with the Android build (M10: Keystore key behind the fingerprint). Until then it is off. */
export const biometrics = {
  available: false as boolean,
  async unlock(): Promise<Uint8Array | null> {
    return null;
  },
};
