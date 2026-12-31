import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { totalBehind } from "@arthashastra/core/src/views/behind";
import { monthOf } from "@arthashastra/core/src/views/index";
import { Card, EmptyState, Hero, PaymentList, SecondaryButton, SubScreen, Text, TotalLine } from "../components";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR, formatMonth } from "../lib/format";
import { activityHref, backTarget, paymentsHref, readTotal, type TotalParams } from "../lib/nav";

const NAMES = { left: "Left to spend", spent: "Spent", expenses: "Expenses", invested: "Invested", income: "Income", moved: "Moved between accounts", refunds: "Refunds", lent: "Lent to people", wants: "Wants" } as const;
const ACTIVITY = { left: "all", spent: "all", expenses: "spending", invested: "investments", income: "income", moved: "own", refunds: "all", lent: "all", wants: "spending" } as const;

/** The payments behind one total (CR-060): tap an amount anywhere and see exactly what adds up to it. */
export default function Payments() {
  const router = useRouter();
  const device = useDevice();
  const params = useLocalSearchParams<TotalParams>();
  const today = istDay(new Date(device.now()).toISOString());
  const q = readTotal(params, monthOf(new Date(device.now()).toISOString()));
  const back = backTarget(params.from, "/activity");
  const { data: t } = useView((db) => totalBehind(db, q), [JSON.stringify(q)]);
  const title = params.name?.slice(0, 60) || (q.day && q.of === "spent" ? "Spent this day" : NAMES[q.of]);
  const when = q.day ? formatDay(q.day, true) : formatMonth(q.month);
  const over = (t?.totalPaise ?? 0) < 0;
  return (
    <SubScreen title={title} back={back}>
      {t ? (
        <>
          <Hero label={q.of === "left" && over ? "Spent more than income by" : q.of === "lent" && over ? "More came back than you lent" : title} value={formatINR(Math.abs(t.totalPaise))} sub={`${t.items.length} ${t.items.length === 1 ? "payment" : "payments"}, ${when}`} />
          {t.parts.length > 0 ? (
            <Card>
              <Text variant="title-md" accessibilityRole="header">
                How this is worked out
              </Text>
              {t.parts.map((p) => (
                <TotalLine key={p.label} label={p.minus ? `Take away ${p.label.toLowerCase()}` : p.label} paise={p.paise} minus={p.minus} />
              ))}
              <View className="my-1 h-px bg-outline-variant" />
              <TotalLine strong label={NAMES[q.of]} paise={t.totalPaise} />
              {t.leftOut.length > 0 ? (
                <View className="mt-2">
                  <Text variant="label-md" className="text-on-surface-variant">
                    Left out of this amount
                  </Text>
                  {t.leftOut.map((p) => (
                    <TotalLine key={p.label} muted label={p.label} paise={p.paise} />
                  ))}
                </View>
              ) : null}
            </Card>
          ) : null}
          {t.items.length === 0 ? <EmptyState icon="receipt_long" title="No payments here" text={`Nothing adds up to this amount in ${when}.`} /> : <PaymentList rows={t.items} month={q.month} today={today} from={paymentsHref(q, { name: params.name, from: back })} />}
          <SecondaryButton label={`See all of ${formatMonth(q.month)} in Activity`} onPress={() => router.replace(activityHref(ACTIVITY[q.of], q.month) as never)} />
        </>
      ) : null}
    </SubScreen>
  );
}
