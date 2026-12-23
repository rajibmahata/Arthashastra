import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import { monthlyReport, reportMonthFor } from "@arthashastra/core/src/insights/index";
import { monthName } from "@arthashastra/core/src/chat/index";
import { monthOf, shiftMonth } from "@arthashastra/core/src/views/index";
import { NONE, type TotalQuery } from "@arthashastra/core/src/views/behind";
import { Card, EmptyState, Icon, Money, SubScreen, Text } from "../components";
import { useDevice, useView } from "../lib/device";
import { formatINR } from "../lib/format";
import { paymentsHref } from "../lib/nav";

/** A line whose amount opens the payments behind it. */
const Line = ({ label, paise, onPress }: { label: string; paise: number; onPress: () => void }) => (
  <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[44px] flex-row items-center gap-2">
    <Text variant="body-md" className="flex-1 text-on-surface-variant">
      {label}
    </Text>
    <Money text={formatINR(paise)} />
    <Icon name="chevron_right" size={16} />
  </Pressable>
);

/** F13: what happened in one month, in plain words. The numbers are the ones on Home. */
export default function Report() {
  const router = useRouter();
  const device = useDevice();
  const { month: param } = useLocalSearchParams<{ month?: string }>();
  const month = param && /^\d{4}-\d{2}$/.test(param) ? param : reportMonthFor(device.now());
  const { data: r } = useView((db, now) => monthlyReport(db, month, now), [month]);
  const go = (by: number): void => router.setParams({ month: shiftMonth(month, by) });
  const show = (q: Omit<TotalQuery, "month">, name?: string): void => router.push(paymentsHref({ ...q, month }, { name, from: `/report?month=${month}` }) as never);
  return (
    <SubScreen title="Monthly report" back="/(tabs)">
      <View className="flex-row items-center justify-between">
        <Pressable accessibilityRole="button" accessibilityLabel="Previous month" onPress={() => go(-1)} className="h-11 w-11 items-center justify-center rounded-full">
          <Icon name="chevron_left" />
        </Pressable>
        <Text variant="title-lg" accessibilityRole="header">
          {monthName(month)}
        </Text>
        {month < monthOf(new Date(device.now()).toISOString()) ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Next month" onPress={() => go(1)} className="h-11 w-11 items-center justify-center rounded-full">
            <Icon name="chevron_right" />
          </Pressable>
        ) : (
          <View className="h-11 w-11" />
        )}
      </View>
      {r ? (
        r.empty ? (
          <EmptyState icon="auto_awesome" title="Nothing to report yet" text="Add a bank statement or let the Android app read your bank messages, then come back." />
        ) : (
          <>
            <Card>
              {r.lines.map((l) => (
                <Text key={l} variant="body-lg" className="py-1">
                  {l}
                </Text>
              ))}
            </Card>
            <Card>
              <Line label="Income" paise={r.home.incomePaise} onPress={() => show({ of: "income" })} />
              <Line label="Spent" paise={r.home.spentPaise} onPress={() => show({ of: "spent" })} />
              <Line label={r.home.leftPaise >= 0 ? "Kept" : "Spent more than income"} paise={Math.abs(r.home.leftPaise)} onPress={() => show({ of: "left" }, r.home.leftPaise >= 0 ? "Kept" : "Spent more than income")} />
            </Card>
            {r.topCategories.length > 0 ? (
              <Card>
                <Text variant="title-md" accessibilityRole="header">
                  Where it went
                </Text>
                {r.topCategories.map((c) => (
                  <Line key={c.key ?? c.label} label={`${c.label} · ${c.sharePct}%`} paise={c.paise} onPress={() => show({ of: "spent", category: c.key ?? NONE }, c.label)} />
                ))}
              </Card>
            ) : null}
            {r.topMerchants.length > 0 ? (
              <Card>
                <Text variant="title-md" accessibilityRole="header">
                  Top payees
                </Text>
                {r.topMerchants.map((m) => (
                  <Line key={m.key ?? m.label} label={m.label} paise={m.paise} onPress={() => show({ of: "spent", payee: m.key ?? NONE }, m.label)} />
                ))}
              </Card>
            ) : null}
            <Pressable accessibilityRole="link" onPress={() => router.push("/ask")} className="min-h-[44px] justify-center">
              <Text variant="label-lg" className="text-primary">
                Ask a question about this month
              </Text>
            </Pressable>
          </>
        )
      ) : null}
    </SubScreen>
  );
}
