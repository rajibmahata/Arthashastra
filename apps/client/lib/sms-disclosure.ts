/**
 * Shown before Android asks for the message permission. Google Play requires this in-app disclosure, with an
 * explicit agree button, for READ_SMS and RECEIVE_SMS. Keep it true to the code and to public/privacy.html.
 */
export const SMS_DISCLOSURE = {
  title: "Before you allow bank messages",
  points: [
    "Arthashastra reads SMS messages from bank senders, including the last 90 days and new ones as they arrive, even when the app is closed if you turn on background checks. It uses them to record your transactions and balances.",
    "Messages from other senders are skipped, and one time codes and scam messages are not saved.",
    "Message text is read on this phone and is not sent to our server. To label a payment, the payee name, amount and bank codes are sent over an encrypted connection, processed and not stored there.",
    "Your records are kept encrypted on this phone, and synced only in an encrypted form that our server cannot read.",
  ],
  policy: "Read the privacy policy",
  agree: "I agree, continue",
  decline: "Not now",
} as const;

export type SmsAnswer = "granted" | "denied" | "blocked";

/** What to say after a refusal. The app works without messages, so it says how. */
export const SMS_REFUSED: Record<Exclude<SmsAnswer, "granted">, string> = {
  denied: "Bank messages stay off. You can allow them here at any time, or upload a bank statement instead",
  blocked: "Android has bank messages switched off for this app. Open the phone settings, tap Permissions, then SMS, and choose Allow. You can also upload a bank statement instead",
};
