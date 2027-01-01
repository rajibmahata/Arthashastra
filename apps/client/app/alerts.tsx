import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { alertList, type AlertGroup, type AlertRegular } from "@arthashastra/core/src/views/index";
import { ActionBanner, AlertCard, Card, EmptyState, Hero, HeroStat, ManageCostSheet, NavRow, SectionHeader, Skeleton, SubScreen } from "../components";
import { weekTotals } from "../lib/alerts";
import { useView } from "../lib/device";
import { formatINR } from "../lib/format";
import { notificationPermission } from "../lib/notifier";
import { useOnReturn } from "../lib/use-on-return";

const GROUPS: readonly { id: AlertGroup; title: string }[] = [
  { id: "investments", title: "Upcoming investments" },
  { id: "dues", title: "Upcoming payments" },
  { id: "regular", title: "Regular expenses" },
  { id: "checks", title: "Worth a look" },
];

/** S3: what is coming up and what to check. An alert leaves by itself once it is paid or no longer true (CR-093). */
export default function Alerts() {
  const router = useRouter();
  const { data: alerts } = useView((db, now) => alertList(db, now));
  const [shop, setShop] = useState<AlertRegular | null>(null);
  const [off, setOff] = useState(false);
  useOnReturn(() => void notificationPermission().then((p) => setOff(p === "default" || p === "denied"), () => undefined));
  const week = weekTotals(alerts ?? []);
  const total = week.investPaise + week.payPaise;
  return (
    <SubScreen title="Alerts" back="/(tabs)">
      {off ? <ActionBanner icon="notifications" title="Notifications are off" text="Turn them on to be told in time" onPress={() => router.push("/notifications?from=%2Falerts" as never)} /> : null}
      {alerts === null ? <Skeleton height={160} /> : null}
      {total > 0 ? (
        <Hero label="Going out in the next 7 days" value={formatINR(total, { compact: true })}>
          <View className="flex-row gap-2">
            <HeroStat label="To invest" paise={week.investPaise} />
            <HeroStat label="To pay" paise={week.payPaise} />
          </View>
        </Hero>
      ) : null}
      {alerts?.length === 0 ? <EmptyState icon="notifications" title="Nothing needs you now" text="Upcoming investments, bills, your regular shops and anything odd show up here. They leave by themselves once they are paid." /> : null}
      {GROUPS.map((g) => {
        const mine = (alerts ?? []).filter((a) => a.group === g.id);
        return mine.length === 0 ? null : (
          <View key={g.id} className="gap-3">
            <SectionHeader title={g.title} trailing={String(mine.length)} />
            {mine.map((a) => (
              <AlertCard key={a.id} a={a} onManage={setShop} />
            ))}
          </View>
        );
      })}
      <Card>
        <NavRow icon="tune" title="Alert rules" sub="What each alert looks for, and which ones you want" onPress={() => router.push("/notifications?from=%2Falerts" as never)} />
      </Card>
      <ManageCostSheet shop={shop} onClose={() => setShop(null)} />
    </SubScreen>
  );
}
