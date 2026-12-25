// The first Home and the guides behind it (CR-064): choose a source, allow bank messages, get a statement, ready.
// These only draw; the screens decide what happens.
import { useWindowDimensions, View } from "react-native";
import Svg from "react-native-svg";
import { COLORS } from "../design/tokens";
import type { FirstLook } from "../lib/first-look";
import { SMS_DISCLOSURE } from "../lib/sms-disclosure";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { WIDE } from "./Chrome";
import { Ring } from "./HomeParts";
import { Icon, type IconName } from "./Icon";
import { Rupee } from "./IntroArt";
import { Spinner } from "./Loader";
import { NavRow } from "./Rows";
import { SecurityTicks } from "./PrivacyBar";
import { PrivacyNote } from "./Screen";
import { IconTile, StatusChip } from "./ScreenParts";
import { GuideStep, TickLine } from "./SetupParts";
import { Card } from "./Surfaces";
import { Money, Text } from "./Text";

interface Choice {
  icon: IconName;
  title: string;
  badge?: string;
  text: string;
  facts: string[];
  action: string;
  onPress: () => void;
}

function ChoiceCard({ it, main }: { it: Choice; main: boolean }) {
  const Button = main ? PrimaryButton : SecondaryButton;
  return (
    <Card>
      <View className="gap-3">
        <View className="flex-row items-center gap-3">
          <IconTile icon={it.icon} tone="teal" size={56} />
          <View className="flex-1 gap-1">
            {it.badge ? <StatusChip tone="good" text={it.badge} /> : null}
            <Text variant="title-lg" accessibilityRole="header">
              {it.title}
            </Text>
          </View>
        </View>
        <Text variant="body-md" className="text-on-surface-variant">
          {it.text}
        </Text>
        {it.facts.map((f) => (
          <TickLine key={f} text={f} />
        ))}
        <Button large label={it.action} onPress={it.onPress} />
      </View>
    </Card>
  );
}

export interface AddPaymentsProps {
  /** The app can read bank messages here (Android). */
  messages: boolean;
  onMessages: () => void;
  onStatement: () => void;
}

function choices({ messages, onMessages, onStatement, wide }: AddPaymentsProps & { wide: boolean }): Choice[] {
  const statement: Choice = {
    icon: "upload_file",
    title: "Upload a bank statement",
    ...(messages ? {} : { badge: wide ? "Works on this laptop" : "Works in this browser" }),
    text: "Use the PDF or Excel file from your bank. We show you how to get it.",
    facts: ["Works with a password on the file", "The file is read once and not kept"],
    action: "Upload a statement",
    onPress: onStatement,
  };
  if (messages)
    return [
      {
        icon: "sms",
        title: "Read my bank messages",
        badge: "Quickest",
        text: "The app finds payments in the messages your bank already sent you.",
        facts: ["Fills in the last 90 days", "Skips personal messages and one time codes"],
        action: "Turn on bank messages",
        onPress: onMessages,
      },
      statement,
    ];
  return [
    statement,
    {
      icon: "sms",
      title: "Read my bank messages",
      text: "This needs the Android app. Sign in there with the same email, and your payments show up here too.",
      facts: [],
      action: "Get the Android app",
      onPress: onMessages,
    },
  ];
}

function ExampleCard() {
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Example of your dashboard: 24,300 rupees left to spend this month" className="flex-row items-center gap-4 rounded-lg bg-primary-container p-4">
      <View className="flex-1">
        <Text variant="label-md" className="text-on-primary-container">
          Example of your dashboard
        </Text>
        <Money text="₹24,300" variant="headline-lg" className="text-on-primary-container" />
        <Text variant="body-sm" className="text-on-primary-container">
          left to spend this month
        </Text>
      </View>
      <View className="h-[76px] w-[76px] items-center justify-center">
        <Svg width={76} height={76} style={{ position: "absolute" }}>
          <Ring size={76} stroke={9} pct={60} color={COLORS.dark.primary} track={COLORS.light.primary} />
        </Svg>
        <Text variant="label-lg" className="text-on-primary-container">
          60%
        </Text>
      </View>
    </View>
  );
}

/** Home until the first payment is there: two ways in, and a way past. */
export function FirstHome({ onSkip, ...rest }: AddPaymentsProps & { onSkip: () => void }) {
  const wide = useWindowDimensions().width >= WIDE;
  return (
    <>
      <Text variant="body-lg" className="-mt-2 text-on-surface-variant">
        Choose one to begin. You can add the other later. Your dashboard opens right after.
      </Text>
      {choices({ ...rest, wide }).map((c, i) => (
        <ChoiceCard key={c.title} it={c} main={i === 0} />
      ))}
      <ExampleCard />
      <SecondaryButton label="Look around first" onPress={onSkip} />
    </>
  );
}

/** The same two choices as rows, on top of a dashboard that is still empty. */
export function AddPayments(props: AddPaymentsProps) {
  return (
    <Card>
      <Text variant="title-lg" accessibilityRole="header">
        Add your payments
      </Text>
      {choices({ ...props, wide: false }).map((c) => (
        <NavRow key={c.title} icon={c.icon} title={c.title} sub={c.facts[0] ?? "Needs the Android app"} onPress={c.onPress} />
      ))}
    </Card>
  );
}

/** What is read and why, before Android asks (required by Google Play), and what Android will ask. */
export function SmsAsk({ onAgree, onDecline, onPolicy }: { onAgree: () => void; onDecline: () => void; onPolicy: () => void }) {
  return (
    <>
      <Text variant="body-md" className="text-on-surface-variant">
        {SMS_DISCLOSURE.why}
      </Text>
      <SecurityTicks where="messages" />
      <Card>
        <View className="gap-4">
          {SMS_DISCLOSURE.points.map((p) => (
            <View key={p.title} className="flex-row items-start gap-3">
              <IconTile icon={p.icon} tone="teal" />
              <View className="flex-1 gap-0.5">
                <Text variant="title-md">{p.title}</Text>
                <Text variant="body-md" className="text-on-surface-variant">
                  {p.text}
                </Text>
              </View>
            </View>
          ))}
        </View>
      </Card>
      <View className="gap-3 rounded-lg bg-surface-container-high p-4">
        <Text variant="title-md">Next, your phone asks about SMS</Text>
        <View accessible accessibilityRole="image" accessibilityLabel="A drawing of the question, with Allow marked" className="flex-row gap-2">
          <View className="flex-1 items-center rounded-full bg-primary py-2">
            <Text variant="label-lg" className="text-on-primary">
              Allow
            </Text>
          </View>
          <View className="flex-1 items-center rounded-full bg-surface-container-lowest py-2">
            <Text variant="body-md" className="text-on-surface-variant">
              Do not allow
            </Text>
          </View>
        </View>
        <Text variant="body-md" className="text-on-surface-variant">
          Tap Allow. You can turn it off at any time in the phone settings.
        </Text>
      </View>
      <PrimaryButton large label={SMS_DISCLOSURE.agree} onPress={onAgree} />
      <SecondaryButton large label={SMS_DISCLOSURE.decline} onPress={onDecline} />
      <SecondaryButton label={SMS_DISCLOSURE.policy} onPress={onPolicy} />
    </>
  );
}

const READING = [
  { title: "Messages allowed", text: "Only bank senders are opened" },
  { title: "Finding your payments", text: "The last 90 days" },
  { title: "Sorting them", text: "Food, rent, bills, savings and more" },
  { title: "Opening your dashboard", text: "" },
] as const;

/** `at` is the step being worked on, from 1. */
export function SmsReading({ at }: { at: 1 | 2 | 3 }) {
  return (
    <>
      <View className="items-center rounded-xl bg-primary-container py-7">
        <View className="h-[120px] w-[120px] items-center justify-center">
          <View className="absolute">
            <Spinner size={120} stroke={8} tone="inverse-primary" />
          </View>
          <Rupee size={44} />
        </View>
      </View>
      <Text variant="body-md" className="text-on-surface-variant">
        This usually takes a short while. Keep the app open.
      </Text>
      <Card>
        <View accessibilityLiveRegion="polite" className="gap-4">
          {READING.map((s, i) => (
            <View key={s.title} className="flex-row items-start gap-3">
              {i === at ? <Spinner size={24} /> : <Icon name={i < at ? "check_circle" : "radio_button_unchecked"} tone={i < at ? "success" : "outline"} label={i < at ? "Done" : "To do"} />}
              <View className="flex-1">
                <Text variant="title-md" className={i > at ? "text-on-surface-variant" : undefined}>
                  {s.title}
                </Text>
                {s.text ? (
                  <Text variant="body-sm" className="text-on-surface-variant">
                    {s.text}
                  </Text>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      </Card>
      <SecurityTicks where="messages" />
    </>
  );
}

export type SmsStop = "refused" | "none" | "failed";
export const SMS_STOP: Record<SmsStop, { title: string; text: string }> = {
  refused: { title: "Bank messages are off", text: "That is fine. The app works without them. Pick what suits you." },
  none: { title: "No bank messages found", text: "There are no payment messages from your bank in the last 90 days on this phone. New ones are read as they arrive. Until then, pick what suits you." },
  failed: { title: "Reading did not finish", text: "Check your connection and try again. Nothing is recorded twice." },
};

/** Messages were refused, not there, or could not be read: what to do instead. */
export function SmsStopped({ why, onStatement, onAgain, onCash, onSettings }: { why: SmsStop; onStatement: () => void; onAgain: () => void; onCash: () => void; onSettings: () => void }) {
  return (
    <>
      <View className="items-center rounded-xl bg-warning-container py-6">
        <Icon name="sms_failed" size={64} tone="on-warning-container" />
      </View>
      <Text variant="body-md" className="text-on-surface-variant">
        {SMS_STOP[why].text}
      </Text>
      <Card>
        {why === "failed" ? <NavRow icon="refresh" title="Try again" sub="Reads the bank messages once more" onPress={onAgain} /> : null}
        <NavRow icon="upload_file" title="Upload a bank statement" sub="We show you how to get it" onPress={onStatement} />
        {why === "refused" ? <NavRow icon="sms" title="Try bank messages again" sub="Read what is used, then tap Allow" onPress={onAgain} /> : null}
        <NavRow icon="add" title="Add a cash payment by hand" sub="Start with one, such as today" onPress={onCash} />
      </Card>
      {why === "refused" ? (
        <Card>
          <View className="gap-3">
            <Text variant="title-md">No question from Android this time?</Text>
            <Text variant="body-md" className="text-on-surface-variant">
              Then it is switched off for this app. Open the phone settings, tap Permissions, then SMS, and choose Allow.
            </Text>
            <SecondaryButton label="Open phone settings" onPress={onSettings} />
          </View>
        </Card>
      ) : null}
    </>
  );
}

/** How to get the file, before the upload form. */
export function StatementGuide({ onChoose, phone }: { onChoose: () => void; phone: boolean }) {
  return (
    <>
      <Text variant="body-md" className="text-on-surface-variant">
        It takes a few minutes. Here is how.
      </Text>
      <Card>
        <View className="gap-4">
          <GuideStep n={1} title="Open your bank app or website" text="Look for Statements, or Account statement." />
          <GuideStep n={2} title="Pick the last 3 months" text="More months give a fuller picture." />
          <GuideStep n={3} title="Download it as PDF or Excel" text={phone ? "It is saved in Downloads on this phone." : "It is saved in your Downloads folder."} />
          <GuideStep n={4} title="Come back here and choose the file" text="The app finds the bank and account." />
        </View>
      </Card>
      <View className="flex-row items-start gap-3 rounded-lg bg-warning-container p-4">
        <Icon name="key" tone="on-warning-container" />
        <View className="flex-1 gap-1">
          <Text variant="title-md" className="text-on-warning-container">
            Does the file ask for a password?
          </Text>
          <Text variant="body-md" className="text-on-warning-container">
            Many banks lock the PDF. The email or page you got it from says how the password is made. Type it when we ask. It is used once and never saved.
          </Text>
        </View>
      </View>
      <PrimaryButton large label="Choose the file" icon="upload_file" onPress={onChoose} />
      <PrivacyNote icon="lock" text="Your file is read once to pull out the payments, then forgotten." />
      <Text variant="body-sm" className="text-center text-on-surface-variant">
        PDF, Excel, CSV, text, HTML, ODS or ZIP. Photos and scans cannot be read.
      </Text>
    </>
  );
}

function Stat({ n, one, many }: { n: number; one: string; many: string }) {
  return (
    <View className="flex-1 rounded-md bg-on-primary-container/10 p-3">
      <Money text={String(n)} variant="headline-md" className="text-on-primary-container" />
      <Text variant="body-sm" className="text-on-primary-container">
        {n === 1 ? one : many}
      </Text>
    </View>
  );
}

/** What the first source brought, and the way to the dashboard. */
export function DashboardReady({ look, onOpen, onAccounts, onAlerts }: { look: FirstLook; onOpen: () => void; onAccounts: () => void; onAlerts: () => void }) {
  return (
    <>
      <View className="gap-4 rounded-xl bg-primary-container p-5">
        <View className="h-14 w-14 items-center justify-center rounded-full bg-success-container">
          <Icon name="check" size={32} tone="on-success-container" />
        </View>
        <Text variant="body-lg" className="text-on-primary-container">
          Here is what we found. You can change anything that looks wrong.
        </Text>
        <View className="flex-row gap-2">
          <Stat n={look.payments} one="payment" many="payments" />
          <Stat n={look.accounts} one="account" many="accounts" />
          <Stat n={look.months} one="month" many="months" />
        </View>
      </View>
      <PrimaryButton large label="See my dashboard" onPress={onOpen} />
      <Card>
        <Text variant="title-lg" accessibilityRole="header">
          Good to do next
        </Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          Both are optional, and stay on Home until done.
        </Text>
        <NavRow icon="account_balance" title="Check which accounts are yours" sub="So moves between them are not counted as spending" onPress={onAccounts} />
        <NavRow icon="notifications" title="Turn on alerts" sub="Bills, price changes and low balances" onPress={onAlerts} />
      </Card>
    </>
  );
}
