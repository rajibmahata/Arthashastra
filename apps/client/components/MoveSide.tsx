import { useState } from "react";
import { Pressable, View } from "react-native";
import { linkMove, linkToAccount, moveCandidates } from "@arthashastra/core/src/agents/own-moves";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { accountList, monthOf, type TransactionDetail } from "@arthashastra/core/src/views/index";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR } from "../lib/format";
import { Icon } from "./Icon";
import { FormError } from "./Screen";
import { Text } from "./Text";

/** A move between your accounts whose other side is not linked yet. Cash moves have no other bank. */
export const asksOtherSide = (t: TransactionDetail): boolean => t.list === "own" && !t.pairedWith && !t.duplicateOf && !(t.ruleId ?? "").startsWith("own_move.cash");

/** "Which account was the other side?" Both balances move once it is answered. */
export function MoveSide({ t, onDone }: { t: TransactionDetail; onDone?: (account: string) => void }) {
  const device = useDevice();
  const { error, run } = useAction();
  const [all, setAll] = useState(false);
  const { data: found } = useView((db) => moveCandidates(db, t.id), [t.id]);
  const { data: accounts } = useView((db, now) => accountList(db, monthOf(new Date(now).toISOString())));
  const others = (accounts ?? []).filter((a) => a.kind !== "cash" && (a.last4 === null ? a.name : `${a.name} xx${a.last4}`) !== t.account);
  if (!asksOtherSide(t) || !found) return null;
  const env = () => ({ db: device.db!, engine: device.engine! });
  const done = (name: string): void => {
    device.refresh();
    onDone?.(name);
  };
  const went = t.direction === "debit";
  const row = (key: string, title: string, sub: string, act: () => Promise<void>) => (
    <Pressable key={key} accessibilityRole="button" onPress={() => void run(async () => { await act(); done(title); })} className="min-h-[56px] flex-row items-center gap-3 rounded-md bg-surface-container-lowest px-4 py-2">
      <Icon name="swap_horiz" size={20} tone="primary" />
      <View className="flex-1">
        <Text variant="title-md">{title}</Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          {sub}
        </Text>
      </View>
    </Pressable>
  );
  const showAll = all || found.length === 0;
  if (showAll && others.length === 0) return null;
  return (
    <View className="gap-2 rounded-lg bg-surface-container-low p-4">
      <Text variant="title-md">{went ? "Which account did it go to?" : "Which account did it come from?"}</Text>
      <Text variant="body-sm" className="text-on-surface-variant">
        {showAll ? "Both balances are updated. When the other bank reports it too, it is joined and not counted twice" : "These payments fit. Choose one to link both sides"}
      </Text>
      {showAll
        ? others.map((a) => row(a.id, a.name, a.last4 ? `xx${a.last4}` : "Your account", () => linkToAccount(env(), t.id, a.id)))
        : found.map((c) => row(c.id, c.account ?? "Account not known", `${formatINR(c.amountPaise)} on ${formatDay(istDay(c.occurredAt))}${c.payee ? `, ${c.payee}` : ""}`, () => linkMove(env(), t.id, c.id)))}
      {!showAll && others.length > 0 ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(true)} className="min-h-[44px] justify-center">
          <Text variant="label-lg" className="text-primary">
            None of these, choose an account
          </Text>
        </Pressable>
      ) : null}
      <FormError message={error} />
    </View>
  );
}
