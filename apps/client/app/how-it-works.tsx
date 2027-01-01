import { useState } from "react";
import { View } from "react-native";
import { useAuth } from "../lib/auth-context";
import { kv } from "../lib/kv";
import { TIPS, tipsKey, type TipPage } from "../lib/tips";
import { Card, DayHeader, InfoBanner, SecondaryButton, SubScreen, Text, TxnRow } from "../components";

/** What a moved payment looks like, drawn with the rows of Activity and made up payments. */
const MonthEndPicture = () => {
  const row = { day: "2026-12-31", accountLast4: "1234", time: "10:12" } as const;
  const rent = { ...row, id: "rent", payee: "Rent to landlord", categoryLabel: "Rent to landlord", amountPaise: 1800000, direction: "debit", list: "expenses" } as const;
  const mark = { label: "Sample", on: false };
  return (
    <View accessibilityLabel="Sample: rent of 31 December moved to January" className="gap-3 rounded-lg border border-outline-variant p-3">
      <Text variant="label-md" className="text-on-surface-variant">
        Before, in December
      </Text>
      <Card>
        <TxnRow txn={rent} hideDay month={{ ...mark, text: "Move to Jan" }} />
      </Card>
      <Text variant="label-md" className="text-on-surface-variant">
        After, in December
      </Text>
      <Card>
        <TxnRow txn={{ ...rent, elsewhere: "Counted in January" }} hideDay month={{ ...mark, text: "In Jan", on: true }} />
      </Card>
      <DayHeader label="After, in January: Moved from December" paise={-1800000} />
      <Card>
        <TxnRow txn={rent} month={{ ...mark, text: "From Dec" }} />
      </Card>
    </View>
  );
};

const SECTIONS: { title: string; steps: string[] }[] = [
  {
    title: "1. Start",
    steps: [
      "Create your account with your email and a strong password. Your password never leaves your device.",
      "Set up an authenticator app, which shows a new 6 digit code every 30 seconds. The app takes you through it: get the app, add your account with one tap (or by hand, or with a QR code), type the code. You type a code when you sign in, and again every 30 days.",
      "Turn on fingerprint or face unlock when the app offers it, or under Password and sessions. Then you do not type your password each time.",
      "Save your backup codes. Each one gets you in once if you lose the phone. Choose how to recover if you forget your password: with the admin, or with a 24 word code that only you hold.",
    ],
  },
  {
    title: "2. Add your money",
    steps: [
      "Home offers two ways to begin: read your bank messages, or upload a bank statement. Your dashboard opens after that.",
      "Android phone: allow Arthashastra to read bank messages. It looks only at messages from banks. One time codes and personal messages are dropped on the phone.",
      "Files: tap Upload and choose any file: a bank or card statement, a CAS, your own list of payments or your tracker. PDF, Excel, CSV, text, HTML, ODS and ZIP files work. The app finds out what it is. If it has a password you type it each time. It is never saved.",
      "Investments: upload your CAS, one free PDF with your mutual funds and shares. The upload page shows how to get it from CDSL, NSDL or CAMS. For FD, PPF, EPF and loans, use your Excel tracker.",
    ],
  },
  {
    title: "3. See where it goes",
    steps: [
      "Home shows what came in, what went out and what is left this month.",
      "Activity lists every transaction. Tap one to see what it is and change it. Every label says how it was decided.",
      "Looking for one day? Tap Date at the top of Activity and pick it in the calendar. A dot marks the days with payments. Tap the cross to see the whole month again.",
      "Recurring shows what goes out every month in two sections: expenses, such as rent, EMIs, bills and your regular shops, and investments, such as SIPs. Tap one to change what it is for or to say you paid it, or add one yourself.",
      "Wealth shows what you own and what you owe, with a total for each part and a graph of both. Credit cards and loans are liabilities: they have a minus and are taken away from your net worth.",
      "In Activity, tap a payment and say what it is in one tap: Expense and what it was for, Credit card bill, Income, Own account and more. A credit card bill is never income. When the purchases on the card are in the app, the bill is not counted a second time. You can change that on the payment.",
      "Own account shows your accounts. Tap the one the money went to or came from, and both balances follow. Tap another to change it.",
      "Ask answers plain questions, such as how much did I spend on food in November. Every number comes from your own transactions.",
      "Paid or received on the last two days of a month, but meant for the next one? In Activity tap the small button under the amount, such as Move to Jan, or open the payment and choose the month under Count it in. At the month end a card lets you tick several and move them together. The bank date and your balances stay the same.",
      "Monthly report on Home shows a month with graphs and every detail. Share as PDF makes a file you can send to anyone. You choose if it names your payees, and it never holds an account number.",
    ],
  },
  {
    title: "4. Keep it right",
    steps: [
      "Needs a label in Activity lists the payments the app was not sure about. Pick a category and the app learns your rules.",
      "Alerts (the bell) shows upcoming investments, bills, the usual cost of shops you go to every week, and anything odd. They are made on your device.",
    ],
  },
  {
    title: "5. More than one device",
    steps: [
      "Sign in on a second device with the same email and password. Your data syncs in locked form.",
      "Devices and sync shows each device and lets you remove one.",
    ],
  },
  {
    title: "6. If you forget your password",
    steps: [
      "With the 24 word code: choose Forgot password and type the words.",
      "With admin help: send a request. The admin checks it is you, then gives you a temporary password. You choose a new one at once.",
      "If you lose both the password and the recovery option, the data cannot be opened by anyone. That is what keeps it private.",
    ],
  },
  {
    title: "7. Your privacy",
    steps: [
      "Your money details are stored only on your devices. The server holds locked copies it cannot read.",
      "Nothing is sent to anyone else. There are no ads and no tracking.",
      "The app gives budgeting help only. It does not tell you what to invest in.",
    ],
  },
];

/** S14: the whole app in plain words, in the order a new person meets it. */
export default function HowItWorks() {
  const { vault } = useAuth();
  const [again, setAgain] = useState(false);
  const showAgain = async (): Promise<void> => {
    if (!vault) return;
    for (const page of Object.keys(TIPS) as TipPage[]) await kv.set(tipsKey(vault.email, page), "").catch(() => undefined);
    setAgain(true);
  };
  return (
    <SubScreen title="How this app works">
      <Text variant="body-md" className="text-on-surface-variant">
        Arthashastra keeps track of your money on your own phone. Follow these steps in order.
      </Text>
      {again ? <InfoBanner tone="success" text="The tips show again in Wealth and when you open a payment" /> : <View className="self-start"><SecondaryButton label="Show the tips again" onPress={() => void showAgain()} /></View>}
      {SECTIONS.map((s) => (
        <View key={s.title} className="gap-2">
          <Text variant="title-lg" accessibilityRole="header">
            {s.title}
          </Text>
          <Card>
            {s.steps.map((t) => (
              <View key={t} className="flex-row gap-3 py-2">
                <Text variant="title-md" className="text-primary">
                  {"•"}
                </Text>
                <Text variant="body-md" className="flex-1">
                  {t}
                </Text>
              </View>
            ))}
          </Card>
          {s.title.startsWith("3.") ? <MonthEndPicture /> : null}
        </View>
      ))}
    </SubScreen>
  );
}
