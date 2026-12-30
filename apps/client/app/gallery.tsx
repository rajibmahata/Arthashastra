import { useLocalSearchParams } from "expo-router";
import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AddToAuthenticator, AgentCard, AppHeader, CategoryBars, DailyBars, BiometricCard, BottomTabBar, Card, ChatBubble, CommitmentRow, DividerLabel, DueRow, EmptyState, ErrorState, FilterChips, FingerprintPanel,
  HoldingRow, IconButton, InfoBanner, MoneyFlowBar, MonthSwitcher, NetWorthCard, OfflineBanner, PrimaryButton, RadarAlertCard, SearchField,
  DashboardReady, SecondaryButton, SegmentedToggle, SmsAsk, SmsReading, SmsStopped, StatementGuide, FirstHome, AddPayments, Sheet, Skeleton, SourceRow, StatTile, SubScreen, Text, TextField, ToggleRow, TxnRow,
} from "../components";
import Intro from "./(auth)/intro";
import * as demo from "../fixtures/demo";
import { formatINR } from "../lib/format";
import { useTheme } from "../design/theme";

/** Component gallery on the demo dataset. The real screens arrive in M9b to M9d. */
const GALLERY_DAYS = [
  { day: "2026-12-01", dayOfMonth: 1, paise: 0, count: 0 },
  { day: "2026-12-02", dayOfMonth: 2, paise: 1770, count: 1 },
  { day: "2026-12-03", dayOfMonth: 3, paise: 0, count: 0 },
  { day: "2026-12-04", dayOfMonth: 4, paise: 45000, count: 1 },
  { day: "2026-12-05", dayOfMonth: 5, paise: 12000, count: 1 },
  { day: "2026-12-06", dayOfMonth: 6, paise: 0, count: 0 },
  { day: "2026-12-07", dayOfMonth: 7, paise: 0, count: 0 },
  { day: "2026-12-08", dayOfMonth: 8, paise: 230000, count: 2 },
  { day: "2026-12-09", dayOfMonth: 9, paise: 8500, count: 1 },
  { day: "2026-12-10", dayOfMonth: 10, paise: 0, count: 0 },
  { day: "2026-12-11", dayOfMonth: 11, paise: 0, count: 0 },
  { day: "2026-12-12", dayOfMonth: 12, paise: 31000, count: 1 },
  { day: "2026-12-13", dayOfMonth: 13, paise: 0, count: 0 },
  { day: "2026-12-14", dayOfMonth: 14, paise: 5000, count: 1 },
  { day: "2026-12-15", dayOfMonth: 15, paise: 0, count: 0 },
  { day: "2026-12-16", dayOfMonth: 16, paise: 0, count: 0 },
  { day: "2026-12-17", dayOfMonth: 17, paise: 99900, count: 1 },
  { day: "2026-12-18", dayOfMonth: 18, paise: 0, count: 0 },
  { day: "2026-12-19", dayOfMonth: 19, paise: 2500, count: 1 },
  { day: "2026-12-20", dayOfMonth: 20, paise: 0, count: 0 },
  { day: "2026-12-21", dayOfMonth: 21, paise: 0, count: 0 },
  { day: "2026-12-22", dayOfMonth: 22, paise: 0, count: 0 },
  { day: "2026-12-23", dayOfMonth: 23, paise: 60000, count: 1 },
  { day: "2026-12-24", dayOfMonth: 24, paise: 0, count: 0 },
  { day: "2026-12-25", dayOfMonth: 25, paise: 0, count: 0 },
  { day: "2026-12-26", dayOfMonth: 26, paise: 18000, count: 1 },
  { day: "2026-12-27", dayOfMonth: 27, paise: 0, count: 0 },
  { day: "2026-12-28", dayOfMonth: 28, paise: 0, count: 0 },
  { day: "2026-12-29", dayOfMonth: 29, paise: 0, count: 0 },
  { day: "2026-12-30", dayOfMonth: 30, paise: 0, count: 0 },
  { day: "2026-12-31", dayOfMonth: 31, paise: 4000, count: 1 },
];
const GALLERY_DAILY = { month: "2026-12", days: GALLERY_DAYS, totalPaise: GALLERY_DAYS.reduce((a, d) => a + d.paise, 0), averagePaise: Math.round(GALLERY_DAYS.reduce((a, d) => a + d.paise, 0) / 16), peakDay: "2026-12-08" };
const GALLERY_CATS = [
  { key: "spending.groceries", name: "Groceries", paise: 640_000, count: 14, previousPaise: 520_000, changePct: 23 },
  { key: "spending.food_and_dining", name: "Food and dining", paise: 310_000, count: 9, previousPaise: 330_000, changePct: -6 },
  { key: "spending.transport_and_fuel", name: "Transport and fuel", paise: 120_000, count: 6, previousPaise: 0, changePct: null },
  { key: "spending.shopping", name: "Shopping", paise: 90_000, count: 2, previousPaise: 40_000, changePct: 125 },
  { key: "spending.bills_and_utilities", name: "Bills and utilities", paise: 60_000, count: 3, previousPaise: 60_000, changePct: 0 },
  { key: "spending.fees_and_charges", name: "Fees and charges", paise: 5_900, count: 3, previousPaise: 1_770, changePct: 233 },
  { key: "spending.cash", name: "Cash", paise: 1_770, count: 1, previousPaise: 0, changePct: null },
];

const nothing = (): void => undefined;
/** Pages that only exist on an Android phone, or only once: /gallery?show=ask */
const PAGES: Record<string, () => ReactNode> = {
  ask: () => <SmsAsk onAgree={nothing} onDecline={nothing} onPolicy={nothing} />,
  reading: () => <SmsReading at={2} />,
  refused: () => <SmsStopped why="refused" onStatement={nothing} onAgain={nothing} onCash={nothing} onSettings={nothing} />,
  none: () => <SmsStopped why="none" onStatement={nothing} onAgain={nothing} onCash={nothing} onSettings={nothing} />,
  failed: () => <SmsStopped why="failed" onStatement={nothing} onAgain={nothing} onCash={nothing} onSettings={nothing} />,
  guide: () => <StatementGuide phone onChoose={nothing} />,
  ready: () => <DashboardReady look={{ payments: 214, accounts: 2, months: 3, nothing: false }} onOpen={nothing} onAccounts={nothing} onAlerts={nothing} />,
  first: () => <FirstHome messages onMessages={nothing} onStatement={nothing} onSkip={nothing} />,
  link: () => <AddToAuthenticator installed onAdd={nothing} />,
  fingerprint: () => <FingerprintPanel busy={false} failed={false} onYes={nothing} onNo={nothing} />,
  add: () => <AddPayments messages onMessages={nothing} onStatement={nothing} />,
};

export default function Gallery() {
  const { show } = useLocalSearchParams<{ show?: string }>();
  if (show === "intro") return <Intro />;
  const page = show ? PAGES[show] : undefined;
  return page ? <SubScreen title={show ?? ""}>{page()}</SubScreen> : <Components />;
}

function Components() {
  const insets = useSafeAreaInsets();
  const { scheme } = useTheme();
  const [tab, setTab] = useState("home");
  const [month, setMonth] = useState(demo.DEMO_MONTH);
  const [filter, setFilter] = useState<"all" | "income" | "own">("all");
  const [view, setView] = useState<"list" | "calendar">("list");
  const [q, setQ] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [sync, setSync] = useState(true);
  const [sheet, setSheet] = useState(false);
  const [picked, setPicked] = useState<string | null>("2026-12-08");

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <AppHeader alertCount={2} avatarInitials="AV" />
      <ScrollView contentContainerClassName="gap-4 px-4 pb-8">
        <Text variant="body-sm" className="text-on-surface-variant">
          Component gallery, {scheme} theme
        </Text>
        <Card>
          <DailyBars data={GALLERY_DAILY} onPick={setPicked} selected={picked} today="2026-12-16" />
        </Card>
        <Card>
          <CategoryBars items={GALLERY_CATS} onPick={() => undefined} />
        </Card>
        <MonthSwitcher month={month} onPrev={() => setMonth("2026-11")} onNext={() => setMonth("2026-12")} canNext={month !== demo.DEMO_MONTH} />
        <Card>
          <Text variant="label-md" className="text-on-surface-variant">
            Left this month
          </Text>
          <Text variant="display-lg-mobile" tabular>
            {formatINR(demo.LEFT, { compact: true })}
          </Text>
          <View className="mt-3">
            <MoneyFlowBar segments={demo.flowSegments()} />
          </View>
        </Card>
        <View className="flex-row gap-3">
          <StatTile label="Fixed costs (excl. SIPs)" valuePaise={demo.FIXED_COSTS} compact={false} />
          <StatTile label="Investments" valuePaise={demo.SIPS} tone="good" compact={false} />
        </View>
        <AgentCard insights={["One payment needs a label.", "Your video streaming bill is a day late."]} onReview={() => setSheet(true)} />
        <RadarAlertCard alerts={[{ id: "a", text: "Video streaming went up by 20 percent" }]} />
        <InfoBanner tone="warning" text="3 items need a label" actionLabel="Review" />
        <InfoBanner tone="success" text="All accounts match your statements" />
        <OfflineBanner />
        <Card>
          {demo.DUES.map((d) => (
            <DueRow key={d.id} name={d.name} sub={d.sub} amountPaise={d.paise} daysUntil={d.days} icon={d.icon} tone={d.days < 0 ? "bad" : "neutral"} />
          ))}
          <CommitmentRow group="EMIs" count={demo.COMMITMENTS.emis.count} amountPaise={demo.COMMITMENTS.emis.paise} icon="real_estate_agent" />
        </Card>
        <SearchField value={q} onChangeText={setQ} />
        <FilterChips options={[{ id: "all", label: "All" }, { id: "income", label: "Income" }, { id: "own", label: "Own" }] as const} selected={filter} onSelect={setFilter} />
        <Card>
          {demo.TXNS.map((t) => (
            <TxnRow key={t.id} txn={t} quickChips={t.needsReview ? ["Rent", "Family"] : undefined} />
          ))}
        </Card>
        <SegmentedToggle options={[{ id: "list", label: "List" }, { id: "calendar", label: "Calendar" }] as const} value={view} onChange={setView} />
        <NetWorthCard netPaise={demo.NET_WORTH} assetsPaise={demo.ASSETS} loansPaise={demo.LOANS} />
        <Card>
          {demo.HOLDINGS.map((h) => (
            <HoldingRow key={h.id} name={h.name} source={h.source} asOf={h.asOf} valuePaise={h.paise} />
          ))}
        </Card>
        <Card>
          <SourceRow title="Bank SMS" sub="Only bank senders are read" badge="On" badgeTone="success" actionLabel="Manage" />
          <ToggleRow icon="sync" title="Sync between devices" sub="Encrypted before it leaves this device" value={sync} onChange={setSync} />
        </Card>
        <Card tone="low">
          <TextField label="Email" value={email} onChangeText={setEmail} icon="mail" placeholder="you@example.com" keyboardType="email-address" autoComplete="email" />
          <View className="h-3" />
          <TextField label="Password" value={pw} onChangeText={setPw} icon="lock" secure autoComplete="current-password" />
        </Card>
        <BiometricCard />
        <DividerLabel text="or" />
        <PrimaryButton label="Upload statement" icon="upload_file" />
        <SecondaryButton label="Add manually" icon="add" />
        <View className="flex-row gap-2">
          <IconButton icon="refresh" label="Refresh" />
          <IconButton icon="filter_list" label="Filter" />
        </View>
        <ChatBubble from="user" text="How much did I spend on food?" />
        <ChatBubble from="agent" text="You spent ₹19,000 on food and daily needs this month." />
        <Skeleton height={48} />
        <EmptyState icon="receipt_long" title="No payments yet" text="Upload a statement or allow bank SMS to see your money here." />
        <ErrorState text="Could not read this file. Check the password and try again." onRetry={() => undefined} />
      </ScrollView>
      <BottomTabBar tabs={demo.TABS} active={tab} onSelect={setTab} />
      <Sheet visible={sheet} title="Review actions" onClose={() => setSheet(false)}>
        <Text variant="body-md" className="text-on-surface-variant">
          Confirm or change the label for each uncertain payment.
        </Text>
        <PrimaryButton label="Review now" onPress={() => setSheet(false)} />
      </Sheet>
    </View>
  );
}
