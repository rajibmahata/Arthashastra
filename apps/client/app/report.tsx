import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import { monthlyReport, reportMonthFor } from "@arthashastra/core/src/insights/index";
import { monthName } from "@arthashastra/core/src/chat/index";
import { monthOf, shiftMonth } from "@arthashastra/core/src/views/index";
import { Card, EmptyState, Icon, Money, SubScreen, Text } from "../components";
import { useDevice, useView } from "../lib/device";
import { formatINR } from "../lib/format";

/** F13: what happened in one month, in plain words. The numbers are the ones on Home. */
export default function Report() {
  const router = useRouter();
  const device = useDevice();
  const { month: param } = useLocalSearchParams<{ month?: string }>();
  const month = param && /^\d{4}-\d{2}$/.test(param) ? param : reportMonthFor(device.now());
  const { data: r } = useView((db, now) => monthlyReport(db, month, now), [month]);
  const go = (by: number): void => router.setParams({ month: shiftMonth(month, by) });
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
              <View className="flex-row justify-between py-1">
                <Text variant="body-md" className="text-on-surface-variant">
                  Income
                </Text>
                <Money text={formatINR(r.home.incomePaise)} />
              </View>
              <View className="flex-row justify-between py-1">
                <Text variant="body-md" className="text-on-surface-variant">
                  Spent
                </Text>
                <Money text={formatINR(r.home.spentPaise)} />
              </View>
              <View className="flex-row justify-between py-1">
                <Text variant="body-md" className="text-on-surface-variant">
                  {r.home.leftPaise >= 0 ? "Kept" : "Spent more than income"}
                </Text>
                <Money text={formatINR(Math.abs(r.home.leftPaise))} />
              </View>
            </Card>
            {r.topCategories.length > 0 ? (
              <Card>
                <Text variant="title-md" accessibilityRole="header">
                  Where it went
                </Text>
                {r.topCategories.map((c) => (
                  <View key={c.label} className="flex-row justify-between py-1">
                    <Text variant="body-md">{`${c.label} · ${c.sharePct}%`}</Text>
                    <Money text={formatINR(c.paise)} />
                  </View>
                ))}
              </Card>
            ) : null}
            {r.topMerchants.length > 0 ? (
              <Card>
                <Text variant="title-md" accessibilityRole="header">
                  Top payees
                </Text>
                {r.topMerchants.map((m) => (
                  <View key={m.label} className="flex-row justify-between py-1">
                    <Text variant="body-md">{m.label}</Text>
                    <Money text={formatINR(m.paise)} />
                  </View>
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
