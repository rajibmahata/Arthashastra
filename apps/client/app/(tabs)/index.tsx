import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { reportMonthFor } from "@arthashastra/core/src/insights/index";
import { homeView, monthOf, shiftMonth, type FlowGroup } from "@arthashastra/core/src/views/index";
import { AgentCard, Card, DueRow, EmptyState, MoneyFlowBar, MonthSwitcher, PrimaryButton, TabScreen, Text, Money, type Segment, type SegmentTone } from "../../components";
import { useDevice, useView } from "../../lib/device";
import { formatINR, percent } from "../../lib/format";
import { splitPercent } from "../../lib/split";

const LABEL: Record<FlowGroup, { flow: string; tone: SegmentTone }> = {
  fixed: { flow: "Fixed costs", tone: "primary" },
  investments: { flow: "Investments", tone: "tertiary" },
  daily: { flow: "Food and daily", tone: "secondary" },
  lifestyle: { flow: "Shopping and fun", tone: "warning" },
  transfers: { flow: "Transfers", tone: "outline" },
  other: { flow: "Other", tone: "neutral" },
};
const ORDER: FlowGroup[] = ["fixed", "investments", "daily", "lifestyle", "transfers", "other"];

const ICON = { emi: "real_estate_agent", subscription: "subscriptions", bill: "bolt" } as const;

export default function Home() {
  const router = useRouter();
  const device = useDevice();
  const current = monthOf(new Date(device.now()).toISOString());
  const [month, setMonth] = useState(current);
  const { data: h } = useView((db, now) => homeView(db, month, now), [month]);

  const segments: Segment[] = [];
  if (h) {
    const parts = [...ORDER.map((g) => h.groups[g]), Math.max(0, h.leftPaise)];
    const pct = splitPercent(parts);
    ORDER.forEach((g, i) => {
      if (h.groups[g] > 0) segments.push({ ...LABEL[g], paise: h.groups[g], pct: pct[i] ?? 0 });
    });
    if (h.leftPaise > 0) segments.push({ flow: "Left over", paise: h.leftPaise, pct: pct[ORDER.length] ?? 0, tone: "success" });
  }
  const saved = h && h.incomePaise > 0 ? percent(Math.max(0, h.leftPaise), h.incomePaise) : null;

  return (
    <TabScreen title="Home">
      {h?.empty ? (
        <EmptyState icon="account_balance_wallet" title="No money moves yet" text="Add a bank statement or let the Android app read your bank messages. Everything stays on your devices.">
          <PrimaryButton label="Add a source" onPress={() => router.push("/sources")} />
        </EmptyState>
      ) : h ? (
        <>
          <MonthSwitcher month={month} onPrev={() => setMonth(shiftMonth(month, -1))} onNext={() => setMonth(shiftMonth(month, 1))} canNext={month < current} />
          <Card>
            <View className="flex-row items-start justify-between">
              <View>
                <Text variant="label-md" className="text-on-surface-variant">
                  Monthly income
                </Text>
                <Money text={formatINR(h.incomePaise)} variant="display-lg-mobile" />
              </View>
              {saved !== null ? (
                <Text variant="label-md" className="rounded-full bg-success-container px-3 py-1 text-on-success-container">
                  Saved {saved}%
                </Text>
              ) : null}
            </View>
            <View className="mt-4">
              <MoneyFlowBar segments={segments} />
            </View>
            <View className="mt-4 flex-row items-center justify-between rounded-md bg-surface-container-low px-4 py-3">
              <Text variant="body-md" className="text-on-surface-variant">
                {h.leftPaise >= 0 ? "Left to spend" : "Spent more than income"}
              </Text>
              <Money text={formatINR(Math.abs(h.leftPaise))} variant="title-lg" />
            </View>
            {h.movedPaise > 0 ? (
              <View className="mt-2 flex-row items-center justify-between px-1">
                <Text variant="body-md" className="text-on-surface-variant">
                  Moved between your accounts
                </Text>
                <Money text={formatINR(h.movedPaise)} variant="body-md" />
              </View>
            ) : null}
          </Card>
          {h.insights.length > 0 ? <AgentCard insights={h.insights} onReview={h.needsReview > 0 ? () => router.push({ pathname: "/activity", params: { filter: "review" } }) : undefined} /> : null}
          <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: "/report", params: { month: reportMonthFor(device.now()) } })} className="min-h-[44px] justify-center">
            <Text variant="label-lg" className="text-primary">
              See your monthly report
            </Text>
          </Pressable>
          <View className="flex-row items-center justify-between">
            <Text variant="title-lg" accessibilityRole="header">
              Due soon
            </Text>
            <Pressable accessibilityRole="link" accessibilityLabel="View radar" onPress={() => router.push("/recurring")} className="min-h-[44px] justify-center">
              <Text variant="label-lg" className="text-primary">
                View radar
              </Text>
            </Pressable>
          </View>
          <Card>
            {h.dues.length === 0 ? (
              <Text variant="body-md" className="py-2 text-on-surface-variant">
                Nothing due in the next 2 weeks.
              </Text>
            ) : (
              h.dues.map((d) => <DueRow key={d.id} name={d.name} sub={d.accountLast4 ? `xx${d.accountLast4}` : undefined} amountPaise={d.amountPaise} daysUntil={d.daysUntil} icon={ICON[d.kind as keyof typeof ICON] ?? "event_repeat"} tone={d.daysUntil < 0 ? "bad" : "neutral"} />)
            )}
          </Card>
        </>
      ) : null}
    </TabScreen>
  );
}
