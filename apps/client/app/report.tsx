import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { reportDetails } from "@arthashastra/core/src/insights/details";
import { reportMonthFor } from "@arthashastra/core/src/insights/index";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { latestMonth, shiftMonth } from "@arthashastra/core/src/views/index";
import { NONE, type TotalQuery } from "@arthashastra/core/src/views/behind";
import { Card, CategoryBars, DailyBars, EmptyState, Hero, HeroStat, Icon, InfoBanner, Money, MoneyFlowBar, MonthBars, MonthSwitcher, PrimaryButton, SecondaryButton, SectionHeader, ShareReport, SubScreen, Text } from "../components";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR, formatMonth, monthOnly } from "../lib/format";
import { backTarget, paymentsHref, reportHref } from "../lib/nav";
import { moneySegments } from "../lib/segments";

/** A line whose amount opens what is behind it. */
const Line = ({ label, sub, paise, onPress }: { label: string; sub?: string; paise: number; onPress: () => void }) => (
  <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[48px] flex-row items-center gap-2 py-1">
    <View className="flex-1">
      <Text variant="body-md" numberOfLines={1}>
        {label}
      </Text>
      {sub ? (
        <Text variant="body-sm" className="text-on-surface-variant">
          {sub}
        </Text>
      ) : null}
    </View>
    <Money text={formatINR(paise)} />
    <Icon name="chevron_right" size={16} />
  </Pressable>
);

/** F13, CR-095: one month in numbers, graphs and words, and the same as a PDF. The totals are the ones on Home. */
export default function Report() {
  const router = useRouter();
  const device = useDevice();
  const params = useLocalSearchParams<{ month?: string; from?: string }>();
  const month = params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month) ? params.month : reportMonthFor(device.now());
  const back = backTarget(params.from, "/(tabs)");
  const here = reportHref(month, back);
  const today = istDay(new Date(device.now()).toISOString());
  const { data: r } = useView((db, now) => reportDetails(db, month, now), [month]);
  const { data: newest } = useView((db) => latestMonth(db));
  const [sharing, setSharing] = useState(false);
  const [allRecurring, setAllRecurring] = useState(false);
  const last = newest && newest > today.slice(0, 7) ? newest : today.slice(0, 7); // next month, once a payment is moved there
  const open = (to: string): void => router.setParams({ month: to });
  const show = (q: Omit<TotalQuery, "month">, name?: string): void => router.push(paymentsHref({ ...q, month }, { name, from: here }) as never);
  const change = r?.spentChangePaise ?? 0;
  const over = (r?.home.leftPaise ?? 0) < 0;
  return (
    <SubScreen title="Monthly report" back={back}>
      <MonthSwitcher month={month} onPrev={() => open(shiftMonth(month, -1))} onNext={() => open(shiftMonth(month, 1))} canNext={month < last} />
      {!r ? null : r.quiet ? (
        <EmptyState icon="bar_chart" title={r.empty ? "Nothing to report yet" : `Nothing in ${formatMonth(month)}`} text={r.empty ? "Add a bank statement or let the Android app read your bank messages, then come back." : "No money came in or went out in this month."}>
          {newest && newest !== month ? <SecondaryButton label={`Open ${formatMonth(newest)}`} onPress={() => open(newest)} /> : null}
        </EmptyState>
      ) : (
        <>
          <Hero
            label={r.upTo ? "Spent so far" : "Spent"}
            value={formatINR(r.home.spentPaise)}
            sub={r.previous.spentPaise === 0 ? undefined : change === 0 ? `Same as ${monthOnly(r.previous.month)}` : `${formatINR(Math.abs(change))} ${change > 0 ? "more" : "less"} than ${r.upTo ? "all of " : ""}${monthOnly(r.previous.month)}`}
          >
            <View className="flex-row gap-2">
              <HeroStat label="Income" paise={r.home.incomePaise} onPress={() => show({ of: "income" })} />
              <HeroStat label="Invested" paise={r.home.groups.investments} onPress={() => show({ of: "invested" })} />
              <HeroStat label={over ? "Overspent" : "Kept"} paise={Math.abs(r.home.leftPaise)} onPress={() => show({ of: "left" }, over ? "Spent more than income" : "Kept")} />
            </View>
          </Hero>
          <PrimaryButton icon="share" label="Share as PDF" onPress={() => setSharing(true)} />
          {r.upTo ? <InfoBanner text={`${formatMonth(month)} is not over yet. This is up to ${formatDay(r.upTo)}.`} /> : null}
          <SectionHeader title="In short" />
          <Card>
            {r.lines.map((l) => (
              <View key={l} className="flex-row gap-3 py-1.5">
                <View className="mt-2 h-2 w-2 rounded-full bg-secondary" />
                <Text variant="body-md" className="flex-1">
                  {l}
                </Text>
              </View>
            ))}
          </Card>
          {r.trend.length > 1 ? (
            <>
              <SectionHeader title={`Last ${r.trend.length} months`} />
              <Card>
                <MonthBars months={r.trend} selected={month} onPick={open} />
              </Card>
            </>
          ) : null}
          {r.categories.length > 0 ? (
            <>
              <SectionHeader title="Where it went" />
              <Card>
                <MoneyFlowBar segments={moneySegments(r.home)} onPick={(s) => (s.group ? show({ of: "spent", group: s.group }, s.flow) : show({ of: "left" }))} />
              </Card>
              <Card>
                <CategoryBars items={r.categories} onPick={(key) => show({ of: "spent", category: key ?? NONE }, r.categories.find((c) => c.key === key)?.name)} />
              </Card>
              <SectionHeader title="Day by day" />
              <Card>
                <DailyBars data={r.daily} today={today} onPick={(day) => show({ of: "spent", day })} />
              </Card>
            </>
          ) : null}
          {r.recurring ? (
            <>
              <SectionHeader title="Recurring costs" trailing="Open Recurring" onTrailing={() => router.navigate({ pathname: "/recurring", params: { month } } as never)} />
              {([["Recurring expenses", r.recurring.expenses, "bg-secondary"], ["Recurring investments", r.recurring.investments, "bg-success"]] as const).map(([title, part, tone]) =>
                part.paidPaise > 0 || part.toComePaise > 0 ? (
                  <Card key={title}>
                    <View className="flex-row items-center gap-2 pb-1">
                      <View className={`h-2.5 w-2.5 rounded-full ${tone}`} />
                      <Text variant="title-md" className="flex-1">
                        {title}
                      </Text>
                      <Money text={formatINR(part.paidPaise)} variant="title-lg" />
                    </View>
                    {part.toComePaise > 0 ? (
                      <Text variant="body-sm" className="text-on-surface-variant">
                        About {formatINR(part.toComePaise)} still to come this month
                      </Text>
                    ) : null}
                    {(allRecurring ? part.lines : part.lines.slice(0, 5)).map((l) => (
                      <Line key={l.id} label={l.name} sub={l.day ? `${l.purpose} · ${formatDay(l.day)}` : l.purpose} paise={l.paise} onPress={() => router.push({ pathname: "/recurring-item", params: { id: l.id, from: here } } as never)} />
                    ))}
                    {part.lines.length > 5 ? (
                      <Pressable accessibilityRole="button" onPress={() => setAllRecurring((v) => !v)} className="min-h-[44px] justify-center">
                        <Text variant="label-lg" className="text-primary">
                          {allRecurring ? "Show fewer" : `Show all ${part.lines.length}`}
                        </Text>
                      </Pressable>
                    ) : null}
                  </Card>
                ) : null,
              )}
            </>
          ) : null}
          {r.incomeLines.length > 0 ? (
            <>
              <SectionHeader title="Where the income came from" />
              <Card>
                {r.incomeLines.map((l) => (
                  <Line key={l.key ?? "none"} label={l.label} sub={`${l.sharePct}% of income`} paise={l.paise} onPress={() => show({ of: "income", category: l.key ?? NONE }, l.label)} />
                ))}
              </Card>
            </>
          ) : null}
          {r.payees.length > 0 ? (
            <>
              <SectionHeader title="Paid the most" />
              <Card>
                {r.payees.slice(0, 5).map((p) => (
                  <Line key={p.key ?? "none"} label={p.label} sub={`${p.sharePct}% of spending`} paise={p.paise} onPress={() => show({ of: "spent", payee: p.key ?? NONE }, p.label)} />
                ))}
              </Card>
              <SectionHeader title="Biggest payments" />
              <Card>
                {r.largest.map((t) => (
                  <Line key={t.id} label={t.payee} sub={`${formatDay(t.day)} · ${t.category}`} paise={t.amountPaise} onPress={() => router.push({ pathname: "/transaction", params: { id: t.id, from: here } })} />
                ))}
              </Card>
            </>
          ) : null}
          <SecondaryButton icon="auto_awesome" label="Ask a question about this month" onPress={() => router.push("/ask")} />
          <ShareReport report={r} visible={sharing} onClose={() => setSharing(false)} />
        </>
      )}
    </SubScreen>
  );
}
