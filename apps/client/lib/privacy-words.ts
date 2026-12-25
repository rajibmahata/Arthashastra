import type { Device } from "./device";

/** Where the records are, for the line at the top of Home. Keep it true to the code and to public/privacy.html. */
export function privacyLine(sync: Device["sync"], phone: boolean): { title: string; text: string } {
  return {
    title: phone ? "Your records stay on your phone" : "Only you can open your records",
    text: sync === "syncing" ? "Syncing a locked copy. Our server cannot read it." : phone ? "Encrypted. Only you can open them." : "Encrypted. Nothing readable is left in this browser.",
  };
}

/** What is behind that line, in full. */
export const privacyFacts = (phone: boolean): { icon: "smartphone" | "devices" | "lock" | "receipt_long" | "block"; title: string; text: string }[] => [
  phone
    ? { icon: "smartphone", title: "On your phone", text: "Your payments, balances and notes are kept in an encrypted store on this phone. It opens with your password." }
    : { icon: "devices", title: "In this browser", text: "Your records are open only while you are signed in and unlocked. Lock or close it, and nothing readable is left here." },
  { icon: "lock", title: "A locked copy on our server", text: "It brings your records back on a new phone or a laptop. It is locked before it leaves your device, and we cannot open it." },
  { icon: "receipt_long", title: "What the server reads for a moment", text: "To sort a payment, it gets the payee name and amount. To read a statement, it gets the file. It does not store them." },
  { icon: "block", title: "What never leaves your phone", text: "Your password and the text of your bank messages." },
];
