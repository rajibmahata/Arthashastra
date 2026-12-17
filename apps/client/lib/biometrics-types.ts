export interface Biometrics {
  /** The phone has a sensor and a fingerprint or face is enrolled. */
  supported(): Promise<boolean>;
  enabled(email: string): Promise<boolean>;
  /** Keeps the Data Key behind a Keystore key that needs the fingerprint. Returns false if the person did not confirm. */
  enable(email: string, dk: Uint8Array): Promise<boolean>;
  /** Asks for the fingerprint and returns the Data Key, or null (cancelled, or the enrolment changed: then the password is needed). */
  unlock(email: string): Promise<Uint8Array | null>;
  disable(email: string): Promise<void>;
}
