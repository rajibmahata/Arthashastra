import { useRouter } from "expo-router";
import { groupHoldings, wealthView } from "@arthashastra/core/src/views/index";
import { View } from "react-native";
import { AccountBalanceRow, Card, EmptyState, HoldingRow, InfoBanner, MixBar, NetWorthCard, SecondaryButton, TabScreen, Text } from "../../components";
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
          <NetWorthCard netPaise={w.netPaise} assetsPaise={w.totalPaise} loansPaise={w.loansPaise}>
            <MixBar mix={w.mix} />
          </NetWorthCard>
          {w.loansPaise > 0 ? <InfoBanner tone="info" text="Loans show the amount sanctioned, not what is left to pay." /> : null}

          {w.accounts.length > 0 ? (
            <View className="gap-2">
              <View className="flex-row items-baseline justify-between">
                <Text variant="title-lg" accessibilityRole="header">
                  Bank and cash
                </Text>
                <Text variant="label-lg" className="text-on-surface-variant">
                  {formatINR(w.cashPaise, { compact: true })}
                </Text>
              </View>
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

          {groupHoldings(w.items).map((g) => (
            <View key={g.key} className="gap-2">
              <View className="flex-row items-baseline justify-between">
                <Text variant="title-lg" accessibilityRole="header">
                  {g.title}
                </Text>
                <Text variant="label-lg" className="text-on-surface-variant">
                  {g.items.length > 1 ? `${g.items.length} holdings, ` : ""}
                  {formatINR(g.totalPaise, { compact: true })}
                </Text>
              </View>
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
