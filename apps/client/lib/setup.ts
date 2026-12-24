export type SetupId = "money" | "accounts" | "alerts" | "fingerprint";

export interface SetupStep {
  id: SetupId;
  title: string;
  text: string;
  done: boolean;
  /** The screen that does it. */
  path: string;
}

export interface SetupFacts {
  phone: boolean;
  hasPayments: boolean;
  hasAccounts: boolean;
  alertsOn: boolean;
  /** False where notifications do not exist: the step is then left out. */
  alertsPossible: boolean;
  fingerprintOn: boolean;
  fingerprintPossible: boolean;
}

/** The first steps after signing up, in the order that helps most. Worked out from what is there, never stored. */
export function setupSteps(f: SetupFacts): SetupStep[] {
  const steps: SetupStep[] = [
    f.phone
      ? { id: "money", title: "Read your bank messages", text: "Fills in the last 90 days. A statement works too", done: f.hasPayments, path: "/bank-messages" }
      : { id: "money", title: "Add a bank statement", text: "Any file from your bank. The password is never saved", done: f.hasPayments, path: "/upload?kind=any&guide=1" },
    { id: "accounts", title: "Check which accounts are yours", text: "So moves between them are not counted as spending", done: f.hasAccounts, path: "/accounts" },
  ];
  if (f.alertsPossible) steps.push({ id: "alerts", title: "Turn on alerts", text: "Bills, price changes and low balances", done: f.alertsOn, path: "/notifications" });
  if (f.fingerprintPossible) steps.push({ id: "fingerprint", title: "Unlock with your fingerprint", text: "Quicker than the password, which still works", done: f.fingerprintOn, path: "/security" });
  return steps;
}
