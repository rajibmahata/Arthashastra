import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  AgentCard, AppHeader, BiometricCard, BottomTabBar, Card, ChatBubble, CommitmentRow, DividerLabel, DueRow, EmptyState, ErrorState, FilterChips,
  HoldingRow, IconButton, InfoBanner, MoneyFlowBar, MonthSwitcher, NetWorthCard, OfflineBanner, PrimaryButton, RadarAlertCard, SearchField,
  SecondaryButton, SegmentedToggle, Sheet, Skeleton, SourceRow, StatTile, Text, TextField, ToggleRow, TxnRow,
} from "../components";
import * as demo from "../fixtures/demo";
import { formatINR } from "../lib/format";
import { useTheme } from "../design/theme";

/** Component gallery on the demo dataset. The real screens arrive in M9b to M9d. */
export default function Gallery() {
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

  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top }}>
      <AppHeader alertCount={2} avatarInitials="AV" />
      <ScrollView contentContainerClassName="gap-4 px-4 pb-8">
        <Text variant="body-sm" className="text-on-surface-variant">
          Component gallery, {scheme} theme
        </Text>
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
