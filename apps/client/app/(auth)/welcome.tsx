import { useRouter } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, View, useWindowDimensions, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Card, Icon, IconTile, QrCode, StatusChip, Text, type IconName, type TileTone } from "../../components";
import { APK_URL, useApk, type ApkStatus } from "../../lib/apk";
import { RAJIBLABS_URL } from "../../lib/links";

// Copy on this page follows the house style: no apostrophes, and nothing the app does not do.
const STEPS = [
  "Download the file on your phone.",
  "When Android asks, allow installs from this source. It is asked once.",
  "Open Arthashastra and sign in.",
];

const PROMISES = [
  "Your money data stays on your own devices. This server never sees your amounts, merchants or balances.",
  "What is stored here is locked with your password on your device, so nobody here can read it.",
  "Your password never leaves your device. If you forget it, only the recovery option you chose at signup can restore your data.",
  "Bank messages are read on your phone only to find money messages. One time codes and personal messages are dropped, never stored or sent.",
  "Statements you upload are read and forgotten. PDF passwords are never saved.",
  "No ads and no tracking. It helps you budget and plan cash flow. It never tells you what to invest in.",
];

const FAQ = [
  { q: "Can you see my bank balance?", a: "No. Amounts, merchants and balances are worked out on your own device and locked with your password before anything is sent. The server only holds locked data and has no key to open it." },
  { q: "What if I forget my password?", a: "Your password never leaves your device, so we cannot read it or reset your data for you. Only the recovery option you chose at signup can restore your data." },
  { q: "Does it read my one time codes or personal messages?", a: "Bank messages are read on your phone only to find money messages. One time codes and personal messages are dropped, never stored and never sent." },
  { q: "Does it tell me what to invest in?", a: "No. It helps you budget and plan cash flow. It never gives investment advice." },
  { q: "How do I delete everything?", a: "In the app, open Sources and security and choose Delete account. It removes your account and wipes the data on that device." },
];

function Heading({ kicker, title, text }: { kicker: string; title: string; text?: string }) {
  return (
    <View className="gap-1">
      <Text variant="label-md" className="uppercase text-primary">
        {kicker}
      </Text>
      <Text variant="headline-lg" accessibilityRole="header">
        {title}
      </Text>
      {text ? (
        <Text variant="body-lg" className="max-w-[640px] text-on-surface-variant">
          {text}
        </Text>
      ) : null}
    </View>
  );
}

/** The one big button of the page. Shown even when the file is not there yet, so nobody wonders where the download went. */
function DownloadButton({ status }: { status: ApkStatus }) {
  const ready = status === "ready";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !ready }}
      disabled={!ready}
      onPress={() => void Linking.openURL(APK_URL)}
      className={`h-[68px] flex-row items-center gap-3 self-start rounded-full bg-primary pl-3 pr-6 active:opacity-90 ${ready ? "" : "opacity-60"}`}
    >
      <View className="h-11 w-11 items-center justify-center rounded-md bg-on-primary/15">
        <Icon name="android" size={28} tone="on-primary" />
      </View>
      <View>
        <Text variant="title-lg" className="text-on-primary">
          Download for Android
        </Text>
        <Text variant="label-sm" className="text-on-primary">
          {status === "missing" ? "Not published on this site yet. Ask the owner for the file" : "Android 8 or newer. Direct download"}
        </Text>
      </View>
      {ready ? <Icon name="download" size={24} tone="on-primary" /> : null}
    </Pressable>
  );
}

function QrCard({ small }: { small?: boolean }) {
  return (
    <View className="flex-row items-center gap-3 rounded-lg bg-surface-container-lowest p-3">
      <QrCode text={APK_URL} size={small ? 84 : 132} label="QR code that opens the Android app download" />
      <View className="max-w-[140px]">
        <Text variant="title-md">Scan to install</Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          Point your phone camera here
        </Text>
      </View>
    </View>
  );
}

/** A drawing of the app with made up numbers, so a visitor sees what they get. */
function PhoneMock() {
  const rows: { icon: IconName; tone: TileTone; name: string; sub: string; amount: string; good?: boolean }[] = [
    { icon: "restaurant", tone: "warning", name: "Swiggy", sub: "Food and daily", amount: "₹540" },
    { icon: "real_estate_agent", tone: "teal", name: "Home Loan EMI", sub: "Due in 3 days", amount: "₹18,500" },
    { icon: "payments", tone: "success", name: "Salary", sub: "Income", amount: "+₹1.2L", good: true },
  ];
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="A sample screen of the app with made up numbers" className="w-[290px] rounded-[40px] bg-inverse-surface p-2.5">
      <View className="gap-2 rounded-[32px] bg-background p-4">
        <Text variant="title-md" className="text-primary">
          Arthashastra
        </Text>
        <View className="gap-1 rounded-lg bg-primary-container p-3">
          <Text variant="label-sm" className="text-on-primary-container">
            Left to spend this month
          </Text>
          <Text variant="headline-md" tabular className="text-on-primary-container">
            ₹57,129
          </Text>
          <View className="mt-1 h-2 flex-row overflow-hidden rounded-full">
            <View style={{ flex: 11 }} className="bg-inverse-primary" />
            <View style={{ flex: 12 }} className="bg-tertiary" />
            <View style={{ flex: 12 }} className="bg-secondary" />
            <View style={{ flex: 6 }} className="bg-warning" />
            <View style={{ flex: 48 }} className="bg-success" />
          </View>
        </View>
        {rows.map((r) => (
          <View key={r.name} className="flex-row items-center gap-2 rounded-md bg-surface-container-lowest p-2">
            <IconTile icon={r.icon} tone={r.tone} size={32} />
            <View className="flex-1">
              <Text variant="label-lg">{r.name}</Text>
              <Text variant="label-sm" className="text-on-surface-variant">
                {r.sub}
              </Text>
            </View>
            <Text variant="label-lg" tabular className={r.good ? "text-success" : "text-on-surface"}>
              {r.amount}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Node({ icon, tone, title, text }: { icon: IconName; tone: TileTone; title: string; text: string }) {
  return (
    <View className="flex-1 items-center gap-2 rounded-lg bg-surface-container-lowest p-5">
      <IconTile icon={icon} tone={tone} size={56} />
      <Text variant="title-lg">{title}</Text>
      <Text variant="body-md" className="text-center text-on-surface-variant">
        {text}
      </Text>
    </View>
  );
}

function Link({ icon, tone, label }: { icon: IconName; tone: "on-surface-variant" | "success" | "error"; label: string }) {
  return (
    <View className="flex-row items-start gap-3 py-2">
      <Icon name={icon} size={20} tone={tone} />
      <Text variant="body-md" className="flex-1">
        {label}
      </Text>
    </View>
  );
}

function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <View className="rounded-lg bg-surface-container-lowest px-5 py-2">
      {FAQ.map((f, i) => {
        const on = open === i;
        return (
          <View key={f.q} className={i > 0 ? "border-t border-outline-variant" : ""}>
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: on }} onPress={() => setOpen(on ? null : i)} className="min-h-[56px] flex-row items-center justify-between gap-3 py-3">
              <Text variant="title-md" className="flex-1">
                {f.q}
              </Text>
              <Icon name={on ? "keyboard_arrow_up" : "expand_more"} />
            </Pressable>
            {on ? (
              <Text variant="body-md" className="pb-4 text-on-surface-variant">
                {f.a}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function Section({ band, children, onLayoutY }: { band?: boolean; children: ReactNode; onLayoutY?: (y: number) => void }) {
  return (
    <View onLayout={(e) => onLayoutY?.(e.nativeEvent.layout.y)} className={`w-full items-center ${band ? "bg-surface-container-low" : ""}`}>
      <View className="w-full max-w-[1120px] gap-6 px-5 py-12">{children}</View>
    </View>
  );
}

/** The public front page of the web app: what it is, why it can be trusted, how to get the Android app, who makes it. */
export default function Welcome() {
  const { sha, status } = useApk();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const scroll = useRef<ScrollViewInstance>(null);
  const y = useRef<Record<string, number>>({});
  const mark = (k: string) => (v: number) => {
    y.current[k] = v;
  };
  const go = (k: string) => () => scroll.current?.scrollTo({ y: Math.max(0, (y.current[k] ?? 0) - 8), animated: true });

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <ScrollView ref={scroll} contentContainerClassName="items-center">
        <View className="w-full max-w-[1120px] flex-row items-center justify-between px-5 py-4">
          <View className="flex-row items-center gap-3">
            <View className="h-10 w-10 items-center justify-center rounded-md bg-primary-container">
              <Icon name="account_balance_wallet" tone="on-primary-container" />
            </View>
            <Text variant="title-lg" className="text-primary">
              Arthashastra
            </Text>
          </View>
          <View className="flex-row items-center gap-5">
            {wide ? (
              <>
                <Pressable accessibilityRole="link" onPress={go("how")} className="min-h-[44px] justify-center">
                  <Text variant="label-lg" className="text-on-surface-variant">
                    How it works
                  </Text>
                </Pressable>
                <Pressable accessibilityRole="link" onPress={go("faq")} className="min-h-[44px] justify-center">
                  <Text variant="label-lg" className="text-on-surface-variant">
                    Questions
                  </Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={go("get")} className="min-h-[44px] flex-row items-center gap-2 rounded-full bg-primary px-4">
                  <Icon name="download" size={18} tone="on-primary" />
                  <Text variant="label-lg" className="text-on-primary">
                    Get the app
                  </Text>
                </Pressable>
              </>
            ) : null}
            <Pressable accessibilityRole="button" onPress={() => router.push("/sign-in")} className="min-h-[44px] justify-center rounded-full border border-outline-variant px-4 active:opacity-80">
              <Text variant="label-lg" className="text-primary">
                Sign in
              </Text>
            </Pressable>
          </View>
        </View>

        <View className={`w-full max-w-[1120px] gap-10 px-5 pb-12 pt-4 ${wide ? "flex-row items-center" : ""}`}>
          <View className={`gap-5 ${wide ? "flex-1" : ""}`}>
            <View className="flex-row items-center gap-2 self-start rounded-full bg-warning-container px-3 py-1.5">
              <Icon name="science" size={16} tone="on-warning-container" />
              <Text variant="label-md" className="text-on-warning-container">
                Early access. By invitation
              </Text>
            </View>
            <Text variant={wide ? "display-lg" : "display-lg-mobile"} accessibilityRole="header">
              Know where every rupee goes. <Text variant={wide ? "display-lg" : "display-lg-mobile"} className="text-primary">Your data never leaves your phone.</Text>
            </Text>
            <Text variant="body-lg" className="max-w-[560px] text-on-surface-variant">
              Arthashastra reads your bank messages and statements on your own device, sorts every rupee and reminds you before bills are due. Our server only keeps locked data it cannot open.
            </Text>
            <View className={`gap-4 ${wide ? "flex-row items-center" : ""}`}>
              <DownloadButton status={status} />
              {wide && status === "ready" ? <QrCard small /> : null}
            </View>
            <Pressable accessibilityRole="link" onPress={go("how")} className="min-h-[44px] flex-row items-center gap-2 self-start">
              <Icon name="lock" size={20} tone="primary" />
              <Text variant="label-lg" className="text-primary">
                See how your data is kept
              </Text>
              <Icon name="arrow_forward" size={20} tone="primary" />
            </Pressable>
            <View className="flex-row flex-wrap gap-2">
              {["Works on your device", "Locked with your password", "No ads, no tracking", "One time codes are never stored"].map((b) => (
                <View key={b} className="flex-row items-center gap-1.5 rounded-full bg-surface-container-lowest px-3 py-1.5">
                  <Icon name="check_circle" size={16} tone="success" />
                  <Text variant="label-md">{b}</Text>
                </View>
              ))}
            </View>
          </View>
          <View className="items-center gap-2 self-center">
            <PhoneMock />
            <Text variant="label-sm" className="text-on-surface-variant">
              Sample screen with made up numbers
            </Text>
          </View>
        </View>

        <Section band onLayoutY={mark("how")}>
          <Heading kicker="How your data moves" title="Your money is read on your phone, not on our server" text="Everything readable stays on devices you own. The server only passes locked data between your phone and your laptop, so there is nothing useful for it to leak." />
          <View className={`gap-3 ${wide ? "flex-row items-stretch" : ""}`}>
            <Node icon="smartphone" tone="teal" title="Your phone" text="Reads messages from bank senders only, sorts every rupee and keeps it in an encrypted database." />
            <View className="items-center justify-center py-1">
              <Icon name={wide ? "arrow_forward" : "arrow_upward"} tone="on-surface-variant" />
              <Text variant="label-sm" className="text-on-surface-variant">
                Locked
              </Text>
            </View>
            <Node icon="dns" tone="warning" title="Our server" text="Keeps your login (email and sign in details) and locked data. It has no key to open it, so it never sees your bank accounts, amounts, merchants or balances." />
            <View className="items-center justify-center py-1">
              <Icon name={wide ? "arrow_forward" : "arrow_upward"} tone="on-surface-variant" />
              <Text variant="label-sm" className="text-on-surface-variant">
                Opened only by you
              </Text>
            </View>
            <Node icon="laptop_mac" tone="success" title="Your laptop" text="Opens the same locked data with your password, for uploads and a bigger view." />
          </View>
          <View className={`gap-4 ${wide ? "flex-row" : ""}`}>
            <View className="flex-1 rounded-lg bg-surface-container-lowest p-5">
              <View className="flex-row items-center gap-2 pb-1">
                <Icon name="check_circle" tone="success" />
                <Text variant="title-lg">What our server keeps</Text>
              </View>
              <Link icon="mail" tone="on-surface-variant" label="Your login: email and sign in details. Never your bank logins" />
              <Link icon="lock" tone="on-surface-variant" label="Locked data it has no key to open" />
              <Link icon="devices" tone="on-surface-variant" label="Which devices are signed in, so you can remove one" />
            </View>
            <View className="flex-1 rounded-lg bg-surface-container-lowest p-5">
              <View className="flex-row items-center gap-2 pb-1">
                <Icon name="cancel" tone="error" />
                <Text variant="title-lg">What it never sees or keeps</Text>
              </View>
              <Link icon="payments" tone="on-surface-variant" label="Amounts, merchants, balances or investments" />
              <Link icon="password" tone="on-surface-variant" label="Your password or PDF passwords" />
              <Link icon="sms" tone="on-surface-variant" label="One time codes, personal messages or full account numbers" />
            </View>
          </View>
          <Text variant="title-lg" accessibilityRole="header" className="pt-4">
            Your data in short
          </Text>
          <Card>
            {PROMISES.map((p) => (
              <View key={p} className="flex-row gap-3 py-2">
                <Icon name="lock" size={16} />
                <Text variant="body-md" className="flex-1">
                  {p}
                </Text>
              </View>
            ))}
          </Card>
        </Section>

        <Section>
          <Heading kicker="What it does for you" title="A calm place to manage your money" />
          <View className={`gap-4 ${wide ? "flex-row" : ""}`}>
            {(
              [
                { icon: "receipt_long", tone: "teal", title: "Every rupee sorted", text: "Bank messages and statements become one list, and each label shows which rule set it." },
                { icon: "event_repeat", tone: "warning", title: "Bills before they bite", text: "EMIs, subscriptions and bills are spotted on their own, with a reminder before each is due." },
                { icon: "savings", tone: "success", title: "Budget, not advice", text: "See what is left to spend each day. It never tells you what to buy or invest in." },
              ] as { icon: IconName; tone: TileTone; title: string; text: string }[]
            ).map((c) => (
              <View key={c.title} className="flex-1 gap-3 rounded-lg bg-surface-container-lowest p-5">
                <IconTile icon={c.icon} tone={c.tone} />
                <Text variant="title-lg">{c.title}</Text>
                <Text variant="body-md" className="text-on-surface-variant">
                  {c.text}
                </Text>
              </View>
            ))}
          </View>
        </Section>

        <Section band onLayoutY={mark("get")}>
          <Heading kicker="Get the Android app" title="Download it, then check it is really ours" text="The app is shared from this site, not from Google Play yet, so Android will show a warning. Compare the fingerprint below with your download before you install." />
          <View className={`gap-4 ${wide ? "flex-row items-stretch" : ""}`}>
            <View className="flex-1 gap-4 rounded-lg bg-surface-container-lowest p-5">
              <DownloadButton status={status} />
              <View className="gap-1">
                <Text variant="label-md" className="text-on-surface-variant">
                  File fingerprint (SHA-256). It should match what you downloaded
                </Text>
                <View className="rounded-md bg-surface-container-low p-3">
                  <Text variant="mono-sm" selectable>
                    {sha ?? "Shown here once the file is published"}
                  </Text>
                </View>
              </View>
              <View className="gap-1">
                <Text variant="body-md">Signed by RajibLabs. Needs Android 8 or newer.</Text>
              </View>
              {STEPS.map((s, i) => (
                <View key={s} className="flex-row gap-3">
                  <Text variant="title-md" className="text-primary">
                    {i + 1}
                  </Text>
                  <Text variant="body-md" className="flex-1">
                    {s}
                  </Text>
                </View>
              ))}
            </View>
            {status === "ready" ? (
              <View className="items-center justify-center gap-3 rounded-lg bg-surface-container-lowest p-5">
                <QrCode text={APK_URL} size={160} label="QR code that opens the Android app download" />
                <Text variant="body-sm" className="text-on-surface-variant">
                  On a laptop? Scan this with your phone
                </Text>
              </View>
            ) : null}
          </View>
          <Text variant="title-lg" accessibilityRole="header">
            Why it is not on Google Play
          </Text>
          <Card>
            <Text variant="body-md">
              Arthashastra is a lab product from RajibLabs. There is no budget for a Google Play listing yet, so the app is shared directly from this site and signed by us. Android shows a warning for apps from outside Google Play, and that is expected here. We plan to publish on Google Play as the product grows. Until then, compare the fingerprint above with your download before you install.
            </Text>
          </Card>
        </Section>

        <Section>
          <View className={`gap-5 rounded-lg bg-surface-container-lowest p-6 ${wide ? "flex-row items-center" : ""}`}>
            <View className="h-24 w-24 items-center justify-center rounded-full bg-primary-container">
              <Text variant="headline-lg" className="text-on-primary-container">
                RL
              </Text>
            </View>
            <View className="flex-1 gap-2">
              <Text variant="label-md" className="uppercase text-primary">
                Who makes it
              </Text>
              <Text variant="headline-md" accessibilityRole="header">
                Built by RajibLabs
              </Text>
              <Text variant="body-md" className="max-w-[720px] text-on-surface-variant">
                Arthashastra is a small lab product, made first for one person and now shared with a few testers. Accounts are by invitation for now. Ask the owner if you need one.
              </Text>
              <View className="flex-row flex-wrap items-center gap-3 pt-1">
                <Pressable accessibilityRole="link" accessibilityLabel="Visit RajibLabs, opens rajiblabs.com" onPress={() => void Linking.openURL(RAJIBLABS_URL)} className="min-h-[44px] flex-row items-center gap-2 rounded-full border border-outline-variant px-4 active:opacity-80">
                  <Icon name="open_in_new" size={18} tone="primary" />
                  <Text variant="label-lg" className="text-primary">
                    Visit rajiblabs.com
                  </Text>
                </Pressable>
                <StatusChip text="Early access" tone="warn" />
              </View>
            </View>
          </View>
        </Section>

        <Section band onLayoutY={mark("faq")}>
          <Heading kicker="Questions" title="Before you trust us with your money data" />
          <Faq />
        </Section>

        <View className="w-full max-w-[1120px] gap-1 px-5 py-8">
          <Text variant="title-md" className="text-primary">
            Arthashastra
          </Text>
          <Text variant="body-sm" className="text-on-surface-variant">
            A product of RajibLabs. It helps you budget and plan cash flow. It is not investment advice.
          </Text>
          <Pressable accessibilityRole="link" onPress={() => void Linking.openURL(RAJIBLABS_URL)} className="min-h-[44px] justify-center self-start">
            <Text variant="label-lg" className="text-primary">
              rajiblabs.com
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
