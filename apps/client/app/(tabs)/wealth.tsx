import { useRouter } from "expo-router";
import { groupHoldings, wealthView } from "@arthashastra/core/src/views/index";
import { View } from "react-native";
import { AccountBalanceRow, Card, CardOwedRow, EmptyState, HoldingRow, InfoBanner, MixBar, NetWorthCard, SectionHeader, SecondaryButton, StatGridTile, TabScreen, Text } from "../../components";
import { useView } from "../../lib/device";
import { formatINR } from "../../lib/format";

export default function Wealth() {
  const router = useRouter();
  const { data: w } = useView((db) => wealthView(db));
  const missing = w ? w.accounts.filter((a) => a.balancePaise === null && !a.isCash).length : 0;
  return (
    <TabScreen title="Wealth">
      {w?.empty ? (
        <EmptyState icon="trending_up" title="Nothing here yet" text="Upload a bank statement, add a CAS statement or your Excel tracker, or let the app read your bank messages. Your balances and holdings will appear here." />
      ) : w ? (
        <>
          <NetWorthCard netPaise={w.netPaise} assetsPaise={w.totalPaise} owedPaise={w.loansPaise + w.cardsOwedPaise}>
            <MixBar mix={w.mix} />
          </NetWorthCard>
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
          {w.loansPaise > 0 ? <InfoBanner tone="info" text="Loans show the amount sanctioned, not what is left to pay." /> : null}

          {w.accounts.length > 0 ? (
            <View className="gap-2">
              <SectionHeader title="Bank and cash" trailing={formatINR(w.cashPaise, { compact: true })} />
              <Card>
                {w.accounts.map((a) => (
                  <AccountBalanceRow key={a.id} name={a.name} last4={a.last4} balancePaise={a.balancePaise} balanceDay={a.balanceDay} needsReview={a.needsReview} cash={a.isCash} onPress={() => router.push(a.isCash ? "/cash" : "/accounts")} />
                ))}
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

          {w.cards.length > 0 ? (
            <View className="gap-2">
              <SectionHeader title="Owed on cards" trailing={formatINR(w.cardsOwedPaise, { compact: true })} />
              <Card>
                {w.cards.map((c) => (
                  <CardOwedRow key={c.id} name={c.name} last4={c.last4} owedPaise={c.owedPaise} setDay={c.setDay} onPress={() => router.push("/accounts")} />
                ))}
              </Card>
              <Text variant="body-sm" className="text-on-surface-variant">
                Purchases less refunds and bill payments the app knows of. Tap a card to type what your bank shows, and it is counted from there.
              </Text>
            </View>
          ) : null}

          {groupHoldings(w.items).map((g) => (
            <View key={g.key} className="gap-2">
              <SectionHeader title={g.title} trailing={`${g.items.length > 1 ? `${g.items.length} holdings, ` : ""}${formatINR(g.totalPaise, { compact: true })}`} />
              <Card>
                {g.items.map((i) => (
                  <HoldingRow key={i.id} name={i.name} source={i.source} asOf={i.asOf} valuePaise={i.valuePaise} />
                ))}
              </Card>
            </View>
          ))}
          <Text variant="body-sm" className="text-on-surface-variant">
            This is a record of what you have, not a suggestion to buy or sell.
          </Text>
        </>
      ) : null}
    </TabScreen>
  );
}
