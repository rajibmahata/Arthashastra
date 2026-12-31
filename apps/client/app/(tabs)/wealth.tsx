import { useRouter } from "expo-router";
import { groupHoldings, wealthView } from "@arthashastra/core/src/views/index";
import { View } from "react-native";
import { AccountBalanceRow, Card, EmptyState, HoldingRow, NetWorthCard, OwedRow, OwnOweChart, SectionHeader, SectionTotal, SecondaryButton, StatGridTile, TabScreen, Text, Tip, useTips, type WorthBar } from "../../components";
import { useView } from "../../lib/device";
import { formatDay, formatINR, maskLast4 } from "../../lib/format";

const count = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

export default function Wealth() {
  const router = useRouter();
  const { data: w } = useView((db) => wealthView(db));
  const missing = w ? w.accounts.filter((a) => a.balancePaise === null && !a.isCash).length : 0;
  const owed = w ? w.cards.length + w.loans.length : 0;
  const trackerCards = w?.loans.filter((l) => l.kind === "card").reduce((a, l) => a + l.owedPaise, 0) ?? 0;
  const bars: WorthBar[] = w
    ? [
        { key: "cash", label: "Bank and cash", paise: w.cashPaise },
        { key: "investments", label: "Investments", paise: w.holdingsPaise },
        { key: "other", label: "Other assets", paise: w.otherAssetsPaise },
        { key: "cards", label: "Credit cards", paise: 0 - w.cardsOwedPaise - trackerCards },
        { key: "loans", label: "Loans", paise: trackerCards - w.loansPaise },
      ].filter((b) => b.paise !== 0)
    : [];
  const tour = useTips("wealth", [w !== null && !w.empty, bars.length > 0, owed > 0]);
  return (
    <TabScreen title="Wealth">
      {w?.empty ? (
        <EmptyState icon="trending_up" title="Nothing here yet" text="Upload a bank statement, add a CAS statement or your Excel tracker, or let the app read your bank messages. Your balances and holdings will appear here." />
      ) : w ? (
        <>
          <NetWorthCard netPaise={w.netPaise} assetsPaise={w.totalPaise} owedPaise={w.loansPaise + w.cardsOwedPaise} />
          <Tip tour={tour} n={0} />
          {bars.length > 0 ? (
            <View className="gap-2">
              <SectionHeader title="Own and owe" />
              <OwnOweChart bars={bars} ownPaise={w.totalPaise} owePaise={w.loansPaise + w.cardsOwedPaise} />
              <Tip tour={tour} n={1} />
            </View>
          ) : null}
          {w.mix.length > 1 ? (
            <View className="gap-3">
              <SectionHeader title="Where it sits" />
              <View className="flex-row flex-wrap justify-between gap-y-3">
                {w.mix.map((m) => (
                  <StatGridTile key={m.key} icon={m.key === "cash" ? "account_balance" : m.key === "investments" ? "trending_up" : "savings"} tone={m.key === "cash" ? "teal" : m.key === "investments" ? "success" : "brown"} pct={m.pct} ringTone={m.key === "cash" ? "primary" : m.key === "investments" ? "success" : "tertiary"} value={formatINR(m.paise, { compact: true })} label={m.label} />
                ))}
              </View>
            </View>
          ) : null}

          {w.accounts.length > 0 ? (
            <View className="gap-2">
              <SectionHeader title="Bank and cash" trailing={count(w.accounts.length, "account")} />
              <Card>
                {w.accounts.map((a) => (
                  <AccountBalanceRow key={a.id} name={a.name} last4={a.last4} balancePaise={a.balancePaise} balanceDay={a.balanceDay} needsReview={a.needsReview} cash={a.isCash} onPress={() => router.push(a.isCash ? "/cash" : "/accounts")} />
                ))}
                <SectionTotal label="Total in bank and cash" paise={w.cashPaise} />
              </Card>
              <Text variant="body-sm" className="text-on-surface-variant">
                Each balance is the latest one your bank messages or statements gave, with the day it was given. It is not a live bank balance.
              </Text>
              {missing > 0 ? (
                <View className="self-start">
                  <SecondaryButton label="Upload a statement for the rest" onPress={() => router.push({ pathname: "/upload", params: { kind: "statement" } })} />
                </View>
              ) : null}
            </View>
          ) : null}

          {groupHoldings(w.items).map((g) => (
            <View key={g.key} className="gap-2">
              <SectionHeader title={g.title} trailing={count(g.items.length, "holding")} />
              <Card>
                {g.items.map((i) => (
                  <HoldingRow key={i.id} name={i.name} source={i.source} asOf={i.asOf} valuePaise={i.valuePaise} />
                ))}
                <SectionTotal label={`Total in ${g.title.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`} paise={g.totalPaise} />
              </Card>
            </View>
          ))}
          {w.cards.length + w.loans.length > 0 ? (
            <View className="gap-2">
              <SectionHeader title="Liabilities" trailing={count(owed, "item")} />
              <Card>
                {w.cards.map((c) => (
                  <OwedRow key={c.id} kind="card" name={c.name} sub={[c.last4 ? maskLast4(c.last4) : null, c.setDay ? `set by you on ${formatDay(c.setDay)}` : "from your payments"].filter(Boolean).join(" · ")} owedPaise={c.owedPaise} onPress={() => router.push("/accounts")} />
                ))}
                {w.loans.map((l) => (
                  <OwedRow key={l.id} kind={l.kind} name={l.name} sub={l.kind === "card" ? "Credit card · from your tracker" : "Loan"} owedPaise={l.owedPaise} />
                ))}
                <SectionTotal label="Total you owe" paise={0 - w.loansPaise - w.cardsOwedPaise} />
              </Card>
              <Tip tour={tour} n={2} />
              <Text variant="body-sm" className="text-on-surface-variant">
                Money you owe. It is taken away from what you own.{w.cards.length > 0 ? " Card dues are purchases less refunds and bill payments the app knows of. Tap a card to type what your bank shows." : ""}
                {w.loans.some((l) => l.kind === "loan") ? " A loan shows the amount in your records, which can be more than what is left to pay." : ""}
              </Text>
            </View>
          ) : null}
          <Text variant="body-sm" className="text-on-surface-variant">
            This is a record of what you have, not a suggestion to buy or sell.
          </Text>
        </>
      ) : null}
    </TabScreen>
  );
}
