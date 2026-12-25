import type { Device } from "./device";

// Where the records are and who can open them. Keep it true to the code and to public/privacy.html:
// - the server does keep an encrypted copy, so never say that nothing is stored there;
// - with admin recovery the key is also sealed to the admin, so never say that only the person can open the records.

type Fact = { icon: "smartphone" | "devices" | "lock" | "receipt_long" | "block" | "key"; title: string; text: string };

/** The line at the top of Home. */
export function privacyLine(sync: Device["sync"], phone: boolean): { title: string; text: string } {
  return {
    title: phone ? "Your records stay on your phone" : "Your records are encrypted",
    text:
      sync === "syncing"
        ? "Syncing an encrypted copy. Our server cannot read it."
        : phone
          ? "All financial details are encrypted and locked with your password."
          : "Locked with your password. Nothing readable is left in this browser.",
  };
}

/** The ticks at registration and at the bank messages step. */
export const SECURITY_TITLE = "All your financial details are encrypted";
export function securityTicks(where: "signup" | "messages"): string[] {
  return [
    where === "messages" ? "Your records stay on your phone, locked with your password" : "Your records stay on your own device, locked with your password",
    "Our server stores no financial details that it can read",
    where === "messages" ? "The text of your messages never leaves this phone" : "Your password never leaves this device",
  ];
}

/** What is behind the line on Home, in full. */
export function privacyFacts(phone: boolean, recovery: "admin" | "code"): Fact[] {
  return [
    phone
      ? { icon: "smartphone", title: "On your phone", text: "Your payments, balances and notes are kept in an encrypted store on this phone." }
      : { icon: "devices", title: "In this browser", text: "Your records are open only while you are signed in and unlocked. Lock or close it, and nothing readable is left here." },
    { icon: "lock", title: "An encrypted copy on our server", text: "It brings your records back on a new phone or a laptop. It is locked before it leaves your device, and our server cannot read it." },
    { icon: "receipt_long", title: "What the server reads for a moment", text: "To sort a payment, it gets the payee name and amount. To read a statement, it gets the file. It does not store them." },
    { icon: "block", title: "What never leaves your phone", text: "Your password and the text of your bank messages." },
    {
      icon: "key",
      title: "If you forget your password",
      text:
        recovery === "admin"
          ? "You chose help from the admin. After checking that it is you, the admin can restore your access with a recovery key that is kept offline."
          : "Only your 24 recovery words can open your records. The admin cannot.",
    },
  ];
}
