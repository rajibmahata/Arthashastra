import { View } from "react-native";
import { Card, SubScreen, Text } from "../components";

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
      "Investments: upload your CAS (mutual funds and demat) or your Excel tracker for FD, PPF, EPF and loans.",
    ],
  },
  {
    title: "3. See where it goes",
    steps: [
      "Home shows what came in, what went out and what is left this month.",
      "Activity lists every transaction. Tap one to see what it is and change it. Every label says how it was decided.",
      "Recurring shows EMIs, rent, bills, subscriptions and SIPs that repeat, and what is due soon. Tap one to change it or to say you paid it, or add one yourself.",
      "Wealth shows what you own and what you owe.",
      "Ask answers plain questions, such as how much did I spend on food in November. Every number comes from your own transactions.",
      "Monthly report on Home explains the month in a few sentences.",
    ],
  },
  {
    title: "4. Keep it right",
    steps: [
      "Needs a label in Activity lists the payments the app was not sure about. Pick a category and the app learns your rules.",
      "Alerts (the bell) reminds you about bills, a low balance or anything odd. They are made on your device.",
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
  return (
    <SubScreen title="How this app works">
      <Text variant="body-md" className="text-on-surface-variant">
        Arthashastra keeps track of your money on your own phone. Follow these steps in order.
      </Text>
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
        </View>
      ))}
    </SubScreen>
  );
}
