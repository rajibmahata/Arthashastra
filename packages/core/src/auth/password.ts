/** Password rules (docs/11: at least 10 characters). The server never sees the password, so this runs on the device. */
export const MIN_PASSWORD = 10;

export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters`;
  if (email && password.toLowerCase() === email.toLowerCase()) return "Do not use your email as your password";
  if (/^(.)\1+$/.test(password)) return "Use more than one repeated character";
  return null;
}
