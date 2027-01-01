import { useRouter } from "expo-router";
import { Pressable, View } from "react-native";
import { setOtherSide, type Before, type KindEnv } from "@arthashastra/core/src/agents/kind";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { moveCandidates } from "@arthashastra/core/src/agents/own-moves";
import { accountList, monthOf, type AccountItem, type TransactionDetail } from "@arthashastra/core/src/views/index";
import { useView } from "../lib/device";
import { formatDay, formatINR } from "../lib/format";
import { accountHref } from "../lib/nav";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

/** A move between your accounts. Cash moves have no other bank, and a counted bill is told on the payment of the bank. */
export const asksOtherSide = (t: TransactionDetail): boolean => t.list === "own" && !t.pairedWith?.counted && !t.duplicateOf && !t.notPayment && !(t.ruleId ?? "").startsWith("own_move.cash");

const ICON: Record<string, IconName> = { card: "credit_card", wallet: "wallet" };

function about(a: AccountItem): string {
  const figure = a.kind === "card" ? `${formatINR(a.owedPaise ?? 0)} owed` : a.balancePaise === null ? "No balance yet" : `Balance ${formatINR(a.balancePaise)}`;
  return [a.last4 ? `xx${a.last4}` : null, figure].filter(Boolean).join(" · ");
}

/** "Which account was the other side?" Your accounts, with the chosen one ticked (CR-095). One tap moves both balances, and
 * another tap changes it. `onPick` runs the change; `from` is where the Accounts page goes back to. */
export function MoveSide({ t, from, onPick, onLeave }: { t: TransactionDetail; from: string; onPick: (act: (env: KindEnv) => Promise<Before>, name: string) => void; onLeave?: () => void }) {
  const router = useRouter();
  const { data: found } = useView((db) => moveCandidates(db, t.id), [t.id]);
  const { data: accounts } = useView((db, now) => accountList(db, monthOf(new Date(now).toISOString())));
  if (!asksOtherSide(t) || !found || !accounts) return null;
  const others = accounts.filter((a) => a.kind !== "cash" && a.id !== t.accountId);
  const chosen = others.find((a) => a.id === t.pairedWith?.accountId);
  const question = t.direction === "debit" ? "Which account did it go to?" : "Which account did it come from?";
  const row = (key: string, icon: IconName, title: string, sub: string, on: boolean, act: (env: KindEnv) => Promise<Before>) => (
    <Pressable key={key} accessibilityRole="radio" aria-checked={on} onPress={() => (on ? undefined : onPick(act, title))} className={`min-h-[56px] flex-row items-center gap-3 rounded-md px-4 py-2 ${on ? "bg-primary" : "bg-surface-container-lowest"}`}>
      <Icon name={icon} size={20} tone={on ? "on-primary" : "primary"} />
      <View className="flex-1">
        <Text variant="title-md" className={on ? "text-on-primary" : undefined}>{title}</Text>
        <Text variant="body-sm" className={on ? "text-on-primary" : "text-on-surface-variant"}>
          {sub}
        </Text>
      </View>
      {on ? <Icon name="check" size={20} tone="on-primary" /> : null}
    </Pressable>
  );
  const fits = t.pairedWith ? [] : found;
  return (
    <View className="gap-2 rounded-lg bg-surface-container-low p-4">
      <Text variant="title-md">{question}</Text>
      <Text variant="body-sm" className="text-on-surface-variant">
        {others.length === 0
          ? "No other account of yours is in the app yet. Add it, then choose it here"
          : chosen
            ? "Both balances are updated. Tap another account to change it"
            : "Tap the account. Both balances are updated, and when the other bank reports it too it is not counted twice"}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={question} className="gap-2">
        {fits.length > 0 ? <Text variant="label-md" className="text-on-surface-variant">{fits.length === 1 ? "This payment fits" : "These payments fit"}</Text> : null}
        {fits.map((c) => row(c.id, "swap_horiz", c.account ?? "Account not known", `${formatINR(c.amountPaise)} on ${formatDay(istDay(c.occurredAt))}${c.payee ? `, ${c.payee}` : ""}`, false, (e) => setOtherSide(e, t.id, { payment: c.id })))}
        {fits.length > 0 && others.length > 0 ? <Text variant="label-md" className="text-on-surface-variant">Your accounts</Text> : null}
        {others.map((a) => row(a.id, ICON[a.kind] ?? "account_balance", a.name, about(a), a === chosen, (e) => setOtherSide(e, t.id, { account: a.id })))}
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          onLeave?.();
          router.push(accountHref(chosen?.id, from) as never);
        }}
        className="min-h-[44px] flex-row items-center justify-between gap-2"
      >
        <Text variant="label-lg" className="flex-1 text-primary">
          {chosen ? `Open ${chosen.name} in Accounts` : others.length === 0 ? "Add an account" : "See all your accounts"}
        </Text>
        <Icon name="chevron_right" size={20} tone="primary" />
      </Pressable>
    </View>
  );
}
