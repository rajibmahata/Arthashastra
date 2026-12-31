import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { View } from "react-native";
import { SYSTEM_CATEGORIES } from "@arthashastra/core/src/agents/categories";
import { addCashExpense, cashInHand, parseRupeesToPaise, setCashTracking } from "@arthashastra/core/src/agents/cash";
import { addDays } from "@arthashastra/core/src/agents/days";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { Card, FilterChips, FormError, InfoBanner, PrimaryButton, SecondaryButton, SubScreen, Text, TextField, ToggleRow } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { formatINR } from "../lib/format";

const SPENDING = SYSTEM_CATEGORIES.filter((c) => c[2] === 2 && c[4] === "spending" && c[0] !== "spending.cash").map((c) => ({ id: c[0], label: c[3] }));
const newKey = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

/** Add money you spent in cash. One entry per tap, even if you tap twice. */
export default function Cash() {
  const router = useRouter();
  const device = useDevice();
  const { data: hand } = useView((db) => cashInHand(db));
  const { busy, error, setError, run } = useAction();
  const today = istDay(new Date(device.now()).toISOString());
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<string>("spending.food_and_dining");
  const [when, setWhen] = useState<"today" | "yesterday" | "other">("today");
  const [otherDay, setOtherDay] = useState("");
  const [payee, setPayee] = useState("");
  const [note, setNote] = useState("");
  const [added, setAdded] = useState<string | null>(null);
  const key = useRef(newKey());

  const day = when === "today" ? today : when === "yesterday" ? addDays(today, -1) : otherDay.trim();

  const save = () =>
    run(async () => {
      if (!device.db || !device.engine) throw new Error("Your data is still opening. Try again in a moment");
      const paise = parseRupeesToPaise(amount);
      if (paise === null) return void setError("Enter the amount in rupees, for example 120 or 85.50");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return void setError("Type the day as year-month-day, for example 2026-12-04");
      const r = await addCashExpense(
        { db: device.db, engine: device.engine },
        { amountPaise: paise, categoryKey: category, day, key: key.current, ...(payee.trim() ? { payee } : {}), ...(note.trim() ? { note } : {}) },
        device.now(),
      );
      device.refresh();
      void device.syncNow();
      setAdded(`Added ${formatINR(paise, { paise: true })} for ${SPENDING.find((c) => c.id === category)?.label ?? "spending"}${r.created ? "" : " (already added)"}`);
      key.current = newKey();
      setAmount("");
      setPayee("");
      setNote("");
    });

  const toggle = (on: boolean) =>
    run(async () => {
      if (!device.db || !device.engine) return;
      const changed = await setCashTracking({ db: device.db, engine: device.engine }, on);
      device.refresh();
      setAdded(on ? `ATM withdrawals are now cash in hand. ${changed} changed` : `ATM withdrawals count as spending again. ${changed} changed`);
    });

  return (
    <SubScreen title="Add a cash spend" subtitle="For money you paid in cash, so your totals are complete." back="/">
      {added ? <InfoBanner tone="info" text={added} /> : null}
      <TextField label="Amount in rupees" value={amount} onChangeText={setAmount} icon="payments" keyboardType="decimal-pad" placeholder="120" autoComplete="off" />
      <View className="gap-2">
        <Text variant="label-md" className="text-on-surface-variant">
          What was it for?
        </Text>
        <FilterChips options={SPENDING} selected={category} onSelect={setCategory} />
      </View>
      <View className="gap-2">
        <Text variant="label-md" className="text-on-surface-variant">
          When?
        </Text>
        <FilterChips
          options={[
            { id: "today", label: "Today" },
            { id: "yesterday", label: "Yesterday" },
            { id: "other", label: "Another day" },
          ]}
          selected={when}
          onSelect={setWhen}
        />
        {when === "other" ? <TextField label="Day (year-month-day)" value={otherDay} onChangeText={setOtherDay} placeholder="2026-12-04" autoComplete="off" /> : null}
      </View>
      <TextField label="Paid to (optional)" value={payee} onChangeText={setPayee} icon="person" autoComplete="off" />
      <TextField label="Note (optional)" value={note} onChangeText={setNote} autoComplete="off" />
      <FormError message={error} />
      <PrimaryButton label="Save cash spend" loading={busy} onPress={() => void save()} />
      <SecondaryButton label="Done" onPress={() => router.replace("/")} />

      <Card>
        <ToggleRow
          icon="payments"
          title="Count ATM withdrawals as cash in hand"
          sub="Off: a withdrawal counts as spending. On: it is cash you hold, and only what you spend from it counts, so nothing is counted twice"
          value={hand?.tracking ?? false}
          onChange={(v) => void toggle(v)}
        />
        {hand?.tracking ? (
          <View className="mt-3 gap-1">
            <Text variant="body-md">Withdrawn {formatINR(hand.withdrawnPaise, { paise: true })}</Text>
            <Text variant="body-md">Spent {formatINR(hand.spentPaise, { paise: true })}</Text>
            {hand.depositedPaise > 0 ? <Text variant="body-md">Put back in the bank {formatINR(hand.depositedPaise, { paise: true })}</Text> : null}
            <Text variant="title-md">{hand.inHandPaise >= 0 ? `Cash in hand ${formatINR(hand.inHandPaise, { paise: true })}` : `You spent ${formatINR(-hand.inHandPaise, { paise: true })} more cash than the withdrawals the app knows of`}</Text>
          </View>
        ) : null}
      </Card>
    </SubScreen>
  );
}
