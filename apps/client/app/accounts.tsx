import { useState } from "react";
import { View } from "react-native";
import { accountList, maskUpi } from "@arthashastra/core/src/views/index";
import { Card, EmptyState, FilterChips, FormError, PrimaryButton, SecondaryButton, SubScreen, Text, TextField } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { formatDay, maskLast4 } from "../lib/format";

const KINDS = [
  { id: "bank", label: "Bank account" },
  { id: "card", label: "Credit card" },
  { id: "wallet", label: "Wallet" },
] as const;
const UPI = /^[a-z0-9._-]{2,}@[a-z0-9]{2,}$/i;

function UpiAdder({ accountId }: { accountId: string }) {
  const device = useDevice();
  const [value, setValue] = useState("");
  const { error, setError, run } = useAction();
  return (
    <View className="mt-2 gap-2">
      <TextField label="Add a UPI ID" value={value} onChangeText={setValue} placeholder="name@bank" autoComplete="off" error={error ?? undefined} />
      <View className="self-start">
        <SecondaryButton
          label="Add UPI ID"
          disabled={value.trim().length === 0}
          onPress={() =>
            void run(async () => {
              const id = value.trim().toLowerCase();
              if (!UPI.test(id)) {
                setError("A UPI ID looks like name@bank");
                return;
              }
              await device.engine!.upsert("payment_ids", { account_id: accountId, kind: "upi", value: id });
              setValue("");
              device.refresh();
            })
          }
        />
      </View>
    </View>
  );
}

/** S8: the accounts the app knows. Only the last 4 digits are ever typed or stored (CLAUDE.md rule 4). */
export default function Accounts() {
  const device = useDevice();
  const { data: accounts } = useView((db) => accountList(db));
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"bank" | "card" | "wallet">("bank");
  const [institution, setInstitution] = useState("");
  const [last4, setLast4] = useState("");
  const [name, setName] = useState("");
  const { error, setError, run } = useAction();

  const save = () =>
    run(async () => {
      if (institution.trim().length < 2) return void setError("Enter the bank or wallet name");
      if (!/^\d{4}$/.test(last4)) return void setError("Enter only the last 4 digits");
      const same = accounts?.some((a) => a.kind === kind && a.last4 === last4 && a.institution.toLowerCase() === institution.trim().toLowerCase());
      if (same) return void setError("This account is already added");
      await device.engine!.upsert("accounts", { kind, institution: institution.trim(), last4, display_name: name.trim() || null, is_own: 1 });
      setInstitution("");
      setLast4("");
      setName("");
      setAdding(false);
      device.refresh();
    });

  return (
    <SubScreen title="Accounts and UPI IDs">
      <Text variant="body-md" className="text-on-surface-variant">
        Tell the app which accounts, cards and UPI IDs are yours, so moves between them are not counted as spending. Only the last 4 digits are kept.
      </Text>
      {accounts && accounts.length === 0 ? (
        <EmptyState icon="account_balance" title="No accounts yet" text="Add the accounts your bank messages and statements come from." />
      ) : (
        accounts?.map((a) => (
          <Card key={a.id}>
            <Text variant="title-md">{a.name}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {KINDS.find((k) => k.id === a.kind)?.label ?? a.kind}
              {a.last4 ? ` · ${maskLast4(a.last4)}` : ""} · {a.transactions} transactions{a.lastDay ? ` · latest ${formatDay(a.lastDay, true)}` : ""}
            </Text>
            {a.upiIds.map((u) => (
              <Text key={u.id} variant="body-sm" className="text-on-surface-variant">
                UPI ID {maskUpi(u.value)}
              </Text>
            ))}
            {a.kind === "bank" ? <UpiAdder accountId={a.id} /> : null}
          </Card>
        ))
      )}
      {adding ? (
        <Card>
          <Text variant="title-md">Add an account</Text>
          <FilterChips options={KINDS} selected={kind} onSelect={setKind} />
          <TextField label="Bank or wallet name" value={institution} onChangeText={setInstitution} placeholder="Your bank" />
          <TextField label="Last 4 digits" value={last4} onChangeText={(v) => setLast4(v.replace(/\D/g, "").slice(0, 4))} keyboardType="number-pad" placeholder="1234" />
          <TextField label="Nickname (optional)" value={name} onChangeText={setName} placeholder="Salary account" />
          <FormError message={error} />
          <View className="gap-3">
            <PrimaryButton label="Save account" onPress={() => void save()} />
            <SecondaryButton label="Cancel" onPress={() => setAdding(false)} />
          </View>
        </Card>
      ) : (
        <PrimaryButton label="Add an account" onPress={() => setAdding(true)} />
      )}
    </SubScreen>
  );
}
