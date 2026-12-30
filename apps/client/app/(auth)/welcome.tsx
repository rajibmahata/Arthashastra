import { useRouter } from "expo-router";
import { useRef, useState, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, View, useWindowDimensions, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { Card, Icon, IconTile, QrCode, StatusChip, Text, type IconName, type TileTone, LegalLinks } from "../../components";
import { useTheme } from "../../design/theme";
import { APK_URL, useApk, useApkDetails, type ApkStatus } from "../../lib/apk";
import { API_URL } from "../../lib/config";
import { GUIDE_PATH, PLAY_STORE_URL, PLAY_TEST_URL, RAJIBLABS_URL } from "../../lib/links";

// Copy on this page follows the house style: no apostrophes, and nothing the app does not do.
const STEPS = [
  "Download the file on your phone.",
  "When Android asks, allow installs from this source. It is asked once.",
  "Open Arthashastra and sign in.",
];

const PROMISES = [
  "Your money data stays on your own devices. This server never stores your amounts, merchants or balances in a form it can read.",
  "What is stored here is locked with your password on your device, so our server cannot read it.",
  "Your password never leaves your device. If you forget it, only the recovery option you chose at signup can restore your data.",
  "Bank messages are read on your phone only to find money messages. One time codes and personal messages are dropped, never stored or sent.",
  "Statements you upload are read and forgotten. PDF passwords are never saved.",
  "No ads and no tracking. It helps you budget and plan cash flow. It never tells you what to invest in.",
];

const BADGES: { icon: IconName; text: string }[] = [
  { icon: "phonelink_lock", text: "Works on your device" },
  { icon: "key", text: "Locked with your password" },
  { icon: "block", text: "No ads, no tracking" },
  { icon: "sms_failed", text: "One time codes are never stored" },
];

const FAQ = [
  { q: "Is it on Google Play?", a: "Yes, as a closed test. Google Play shows it only to the Google accounts we invited. Join the test first, then install it. If the page says that the app is not available, switch to the invited account. Ask the owner if you want an invitation." },
  { q: "Can I install it from this site instead?", a: "Yes, if the file is published here. Android shows a warning for apps from outside Google Play, and many phones in India block them. Compare the file fingerprint on this page with your download before you install. The two copies cannot update each other, so to change from one to the other, let your records sync, remove the old copy, then install the new one." },
  { q: "Can you see my bank balance?", a: "No. The server never stores your balance in a form it can read. What it keeps for you is locked with your password on your device, and it has no key to open it. A statement you upload is read to pull out the entries, then forgotten." },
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

/** A main button of the page. `quiet` is the outlined second choice beside a filled one. */
function BigButton({ icon, title, sub, onPress, link, disabled, quiet, end }: { icon: IconName; title: string; sub: string; onPress: () => void; link?: boolean; disabled?: boolean; quiet?: boolean; end?: IconName }) {
  const { scheme, color } = useTheme();
  const [from, to] = scheme === "dark" ? [color("on-primary-container"), color("primary")] : [color("primary-container"), color("primary")];
  const ink = quiet ? "primary" : "on-primary";
  const inkClass = quiet ? "text-primary" : "text-on-primary";
  return (
    <Pressable
      accessibilityRole={link ? "link" : "button"}
      accessibilityState={{ disabled: !!disabled }}
      disabled={!!disabled}
      onPress={onPress}
      className={`min-h-[68px] max-w-full flex-row items-center gap-3 self-start rounded-full py-2 pl-3 pr-6 active:opacity-90 ${quiet ? "border border-outline-variant bg-surface-container-lowest" : "bg-primary"} ${disabled ? "opacity-60" : ""}`}
      style={disabled || quiet ? undefined : { boxShadow: `0px 10px 28px ${color("primary")}55` }}
    >
      {quiet ? null : (
        <View pointerEvents="none" className="absolute inset-0 overflow-hidden rounded-full">
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="download" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor={from} />
                <Stop offset="1" stopColor={to} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill="url(#download)" />
          </Svg>
        </View>
      )}
      <View className={`h-11 w-11 items-center justify-center rounded-md ${quiet ? "bg-surface-container" : "bg-on-primary/15"}`}>
        <Icon name={icon} size={28} tone={ink} />
      </View>
      <View className="shrink">
        <Text variant="title-lg" className={inkClass}>
          {title}
        </Text>
        <Text variant="label-sm" className={inkClass}>
          {sub}
        </Text>
      </View>
      {end ? <Icon name={end} size={24} tone={ink} /> : null}
    </Pressable>
  );
}

/** The file from this site. Shown even when it is not there yet, so nobody wonders where the download went. */
function DownloadButton({ status, size }: { status: ApkStatus; size: string | null }) {
  const ready = status === "ready";
  return (
    <BigButton
      quiet
      icon="android"
      title="Download for Android"
      sub={status === "missing" ? "Not published on this site yet. Ask the owner for the file" : ["From this site", "Android 8 or newer", size].filter(Boolean).join(" · ")}
      disabled={!ready}
      onPress={() => void Linking.openURL(APK_URL)}
      {...(ready ? { end: "download" as const } : {})}
    />
  );
}

function GuideLink() {
  return (
    <Pressable accessibilityRole="link" accessibilityLabel="Read the step by step guide, opens a PDF" onPress={() => void Linking.openURL(`${API_URL}${GUIDE_PATH}`)} className="min-h-[44px] flex-row items-center gap-2 self-start">
      <Icon name="menu_book" size={20} tone="primary" />
      <Text variant="label-lg" className="text-primary">
        Read the step by step guide (PDF)
      </Text>
    </Pressable>
  );
}

/** Google Play first: the closed test, in the order that works. The store page is empty for someone who has not joined. */
function PlayCard({ wide }: { wide: boolean }) {
  return (
    <View className={`gap-6 rounded-lg bg-surface-container-lowest p-5 ${wide ? "flex-row items-center" : ""}`}>
      <View className={`gap-4 ${wide ? "flex-1" : ""}`}>
        <StatusChip text="For invited testers" tone="warn" />
        <Text variant="title-lg" accessibilityRole="header">
          From Google Play
        </Text>
        <Text variant="body-md" className="text-on-surface-variant">
          The app is in a closed test. Both links work only with the Google account that got our invitation, so check that you are signed in to Google Play with it.
        </Text>
        <View className="gap-2">
          <Text variant="title-md">1. Join the test and tap Become a tester</Text>
          <BigButton link quiet icon="science" title="Join the test" sub="Once, before you install" end="open_in_new" onPress={() => void Linking.openURL(PLAY_TEST_URL)} />
        </View>
        <View className="gap-2">
          <Text variant="title-md">2. Install the app on your phone</Text>
          <BigButton link icon="shop" title="Install from Google Play" sub="Free · Android 8 or newer" end="open_in_new" onPress={() => void Linking.openURL(PLAY_STORE_URL)} />
        </View>
        <GuideLink />
      </View>
      {wide ? (
        <View className="items-center gap-3">
          <QrCode text={PLAY_TEST_URL} size={160} label="QR code that opens the Google Play test page" />
          <Text variant="body-sm" className="text-on-surface-variant">
            Scan to join the test on your phone
          </Text>
        </View>
      ) : null}
    </View>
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
function Floating({ icon, tone, label, className }: { icon: IconName; tone: "success" | "primary"; label: string; className: string }) {
  return (
    <View className={`absolute flex-row items-center gap-2 rounded-lg bg-surface-container-lowest px-3 py-2.5 shadow-lg ${className}`}>
      <Icon name={icon} size={20} tone={tone} />
      <Text variant="label-lg">{label}</Text>
    </View>
  );
}

function PhoneMock({ floating }: { floating: boolean }) {
  const rows: { icon: IconName; tone: TileTone; name: string; sub: string; amount: string; good?: boolean }[] = [
    { icon: "restaurant", tone: "warning", name: "Swiggy", sub: "Food · today", amount: "₹540" },
    { icon: "real_estate_agent", tone: "teal", name: "Home Loan EMI", sub: "Due in 3 days", amount: "₹18,500" },
    { icon: "payments", tone: "success", name: "Salary", sub: "Income · 1 Dec", amount: "+₹1.2L", good: true },
  ];
  return (
    <View>
    <View accessible accessibilityRole="image" accessibilityLabel="A sample screen of the app with made up numbers" className="w-[290px] rounded-[40px] bg-inverse-surface p-2.5">
      <View className="gap-2 rounded-[32px] bg-background p-4">
        <View className="flex-row items-center justify-between">
          <Text variant="title-md" className="text-primary">
            Arthashastra
          </Text>
          <Icon name="notifications" size={18} />
        </View>
        <View className="gap-1 rounded-lg bg-primary-container p-3">
          <Text variant="label-sm" className="text-on-primary-container">
            Left to spend this month
          </Text>
          <Text variant="headline-md" tabular className="text-on-primary-container">
            ₹57,129
          </Text>
          <Text variant="label-sm" className="text-on-primary-container">
            About ₹3,570 a day for 16 days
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
      {floating ? (
        <>
          <Floating icon="verified_user" tone="success" label="Read on this phone" className="-left-[90px] top-[130px]" />
          <Floating icon="lock" tone="primary" label="Server stores only locked data" className="-bottom-4 -right-[32px]" />
        </>
      ) : null}
    </View>
  );
}

/** The arrow between two places in the data picture, with a made up sample of what travels: unreadable text. */
function Hop({ wide, label }: { wide: boolean; label: string }) {
  return (
    <View className="items-center justify-center gap-1.5 py-1">
      <View className="flex-row items-center gap-1.5 rounded-md bg-surface-container px-2 py-1">
        <Icon name="lock" size={14} />
        <Text variant="mono-sm" className="text-on-surface-variant">
          x8f2…a91c
        </Text>
      </View>
      <Icon name={wide ? "arrow_forward" : "arrow_upward"} tone="on-surface-variant" />
      <Text variant="label-sm" className="text-on-surface-variant">
        {label}
      </Text>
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
  const apk = useApkDetails(status);
  const [howTo, setHowTo] = useState(false);
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const scroll = useRef<ScrollViewInstance>(null);
  const y = useRef<Record<string, number>>({});
  const mark = (k: string) => (v: number) => {
    y.current[k] = v;
  };
  /* A block inside a section reports its place within that section, so the section offset is added. */
  const go = (k: string, within?: string) => () => scroll.current?.scrollTo({ y: Math.max(0, (y.current[k] ?? 0) + (within ? (y.current[within] ?? 0) : 0) - 8), animated: true });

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
                <Pressable accessibilityRole="link" onPress={go("data", "how")} className="min-h-[44px] justify-center">
                  <Text variant="label-lg" className="text-on-surface-variant">
                    Your data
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
              Arthashastra reads your bank messages on your phone, takes in your statements, sorts every rupee and reminds you before bills are due. Our server only keeps locked data it cannot open.
            </Text>
            <BigButton icon="shop" title="Get it on Google Play" sub="For invited testers. See the two steps" end="arrow_forward" onPress={go("get")} />
            <View className={`gap-4 ${wide ? "flex-row items-center" : ""}`}>
              <DownloadButton status={status} size={apk.size} />
              {wide && status === "ready" ? <QrCard small /> : null}
            </View>
            <Pressable accessibilityRole="link" onPress={go("how")} className="min-h-[44px] flex-row items-center gap-2 self-start">
              <Icon name="lock" size={20} tone="primary" />
              <Text variant="label-lg" className="text-primary">
                See how your data is kept
              </Text>
              <Icon name="arrow_forward" size={20} tone="primary" />
            </Pressable>
            <GuideLink />
            <View className="flex-row flex-wrap gap-2">
              {BADGES.map((b) => (
                <View key={b.text} className="flex-row items-center gap-1.5 rounded-full bg-surface-container-lowest px-3 py-1.5">
                  <Icon name={b.icon} size={18} tone="success" />
                  <Text variant="label-md">{b.text}</Text>
                </View>
              ))}
            </View>
          </View>
          <View className="items-center gap-6 self-center">
            <PhoneMock floating={width >= 1100} />
            <Text variant="label-sm" className="text-on-surface-variant">
              Sample screen with made up numbers
            </Text>
          </View>
        </View>

        <Section band onLayoutY={mark("how")}>
          <Heading kicker="How your data moves" title="Your money is kept on your devices, not on our server" text="Your records are readable only on devices you own. The server passes locked data between your phone and your laptop and never stores anything it can read." />
          <View className={`gap-3 ${wide ? "flex-row items-stretch" : ""}`}>
            <Node icon="smartphone" tone="teal" title="Your phone" text="Reads messages from bank senders only, sorts every rupee and keeps it in an encrypted database." />
            <Hop wide={wide} label="Locked with your key" />
            <Node icon="dns" tone="warning" title="Our server" text="Keeps your login (email and sign in details) and locked data. It has no key to open it, so it never stores your bank accounts, amounts, merchants or balances in a form it can read." />
            <Hop wide={wide} label="Opened only by you" />
            <Node icon="laptop_mac" tone="success" title="Your laptop" text="Opens the same locked data with your password, for uploads and a bigger view." />
          </View>
          <View onLayout={(e) => mark("data")(e.nativeEvent.layout.y)} className={`gap-4 ${wide ? "flex-row" : ""}`}>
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
                <Text variant="title-lg">What it never stores</Text>
              </View>
              <Link icon="payments" tone="on-surface-variant" label="Readable amounts, merchants, balances or investments" />
              <Link icon="key" tone="on-surface-variant" label="Your password or PDF passwords" />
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
          <Heading kicker="Get the Android app" title="Install it from Google Play" text="Google Play is the easiest way, and it keeps the app up to date." />
          <PlayCard wide={wide} />
          <Text variant="title-lg" accessibilityRole="header" className="pt-4">
            Or download the file from this site
          </Text>
          <Text variant="body-md" className="max-w-[640px] text-on-surface-variant">
            Android will show a warning, because the file does not come from Google Play. Compare the fingerprint below with your download before you install.
          </Text>
          <View className={`gap-4 ${wide ? "flex-row items-stretch" : ""}`}>
            <View className="flex-1 gap-4 rounded-lg bg-surface-container-lowest p-5">
              <DownloadButton status={status} size={apk.size} />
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
              <View>
                {(
                  [
                    ["Version", apk.version],
                    ["Published", apk.published],
                    ["Size", apk.size],
                    ["Signed by", "RajibLabs"],
                    ["Needs", "Android 8 or newer"],
                  ] as const
                ).map(([k, v]) =>
                  v ? (
                    <View key={k} className="flex-row justify-between gap-4 border-b border-outline-variant py-2">
                      <Text variant="body-md" className="text-on-surface-variant">
                        {k}
                      </Text>
                      <Text variant="label-lg">{v}</Text>
                    </View>
                  ) : null,
                )}
              </View>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: howTo }} onPress={() => setHowTo(!howTo)} className="min-h-[44px] flex-row items-center gap-2 self-start rounded-full border border-outline-variant px-4 active:opacity-80">
                <Icon name="help" size={18} tone="primary" />
                <Text variant="label-lg" className="text-primary">
                  How to check the fingerprint
                </Text>
              </Pressable>
              {howTo ? (
                <View className="gap-1 rounded-md bg-surface-container-low p-3">
                  <Text variant="body-md">Work out the SHA-256 of the file you downloaded and compare it with the one above. All 64 characters must match. If they do not, delete the file.</Text>
                  <Text variant="body-md">The easiest way is on a computer: download the file there, check it, then copy that same file to your phone.</Text>
                  <Text variant="body-md">On Windows: certutil -hashfile arthashastra.apk SHA256</Text>
                  <Text variant="body-md">On a Mac: shasum -a 256 arthashastra.apk</Text>
                  <Text variant="body-md">On Linux: sha256sum arthashastra.apk</Text>
                </View>
              ) : null}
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
        </Section>

        <Section>
          <View className={`gap-5 rounded-lg bg-surface-container-lowest p-6 ${wide ? "flex-row items-center" : ""}`}>
            <View className="h-24 w-24 items-center justify-center rounded-full bg-primary-container">
              <Text variant="headline-lg" className="text-on-primary-container">
                RM
              </Text>
            </View>
            <View className="flex-1 gap-2">
              <Text variant="label-md" className="uppercase text-primary">
                Who makes it
              </Text>
              <Text variant="headline-md" accessibilityRole="header">
                Built by Rajib Mahata at RajibLabs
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
          <LegalLinks maker />
        </View>
      </ScrollView>
    </View>
  );
}
