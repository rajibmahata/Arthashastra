import { useState } from "react";
import { View } from "react-native";
import { deleteAccount, keepAccount, updateAccount } from "@arthashastra/core/src/agents/accounts";
import { clearAccountBalance, rupeesToPaise, setAccountBalance } from "@arthashastra/core/src/agents/balances";
import { ownNameProblem, ownNames, setOwnNames } from "@arthashastra/core/src/agents/own-name";
import { accountList, maskUpi, monthOf, type AccountItem } from "@arthashastra/core/src/views/index";
import { Card, EmptyState, FilterChips, FormError, InfoBanner, PrimaryButton, SecondaryButton, Sheet, SubScreen, Text, TextField } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR, maskLast4 } from "../lib/format";

const KINDS = [
  { id: "bank", label: "Bank account" },
  { id: "card", label: "Credit card" },
  { id: "wallet", label: "Wallet" },
] as const;
const UPI = /^[a-z0-9._-]{2,}@[a-z0-9]{2,}$/i;
/** A run of 6 or more digits in a name looks like a full account number, which must never be kept (CLAUDE.md rule 4). */
const LONG_NUMBER = /\d[\s-]?\d[\s-]?\d[\s-]?\d[\s-]?\d[\s-]?\d/;
const NUMBER_WARNING = "Do not type an account number here. Use a name and the last 4 digits only";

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

/** Where the balance comes from, in plain words. */
function balanceSource(a: AccountItem): string {
  const from = a.balanceBasis === "set" ? `the balance you set on ${formatDay(a.balanceDay!)}` : `your bank on ${formatDay(a.balanceDay!)}`;
  if (a.balanceSince === 0) return `from ${from}`;
  return `from ${from}, with ${a.balanceSince} ${a.balanceSince === 1 ? "payment" : "payments"} after it`;
}

/** The balance now, and money moved to or from your other accounts this month. */
function Balances({ a }: { a: AccountItem }) {
  return (
    <>
      {a.owedPaise !== null ? (
        <Text variant="body-sm" className="mt-1 text-on-surface-variant">
          Owed {formatINR(0 - a.owedPaise)}, worked out from {a.balanceDay ? `the figure you set on ${formatDay(a.balanceDay)} and the payments after it` : "the payments the app knows"}
        </Text>
      ) : a.balancePaise !== null && a.balanceDay ? (
        <Text variant="body-sm" className="mt-1 text-on-surface-variant">
          Balance {formatINR(a.balancePaise)}, worked out {balanceSource(a)}
        </Text>
      ) : a.kind !== "card" ? (
        <Text variant="body-sm" className="mt-1 text-on-surface-variant">
          No balance yet. Set it with Change, or it comes with the next bank message that shows one
        </Text>
      ) : null}
      {a.movedOutPaise > 0 || a.movedInPaise > 0 ? (
        <Text variant="body-sm" className="text-on-surface-variant">
          This month, between your accounts:{a.movedOutPaise > 0 ? ` ${formatINR(a.movedOutPaise)} sent` : ""}
          {a.movedOutPaise > 0 && a.movedInPaise > 0 ? " and" : ""}
          {a.movedInPaise > 0 ? ` ${formatINR(a.movedInPaise)} received` : ""}. Not spending
        </Text>
      ) : null}
    </>
  );
}

/** Your name as banks print it: money from or to it is a move between your own accounts, not income or spending. */
function OwnNames() {
  const device = useDevice();
  const { data: names } = useView((db) => ownNames(db));
  const [value, setValue] = useState("");
  const { error, setError, run } = useAction();
  const env = () => ({ db: device.db!, engine: device.engine! });
  return (
    <Card>
      <Text variant="title-md">Your name as banks write it</Text>
      <Text variant="body-sm" className="text-on-surface-variant">
        Money that comes from or goes to this name is counted as a move between your own accounts, not as income or spending
      </Text>
      {(names ?? []).map((n) => (
        <View key={n} className="mt-2 flex-row items-center justify-between gap-3">
          <Text variant="body-md">{n}</Text>
          <SecondaryButton label="Remove" onPress={() => void run(async () => { await setOwnNames(env(), (names ?? []).filter((x) => x !== n)); device.refresh(); })} />
        </View>
      ))}
      <View className="mt-2 gap-2">
        <TextField label="Add a name" value={value} onChangeText={setValue} placeholder="First and last name" autoComplete="off" error={error ?? undefined} />
        <View className="self-start">
          <SecondaryButton
            label="Add name"
            disabled={value.trim().length === 0}
            onPress={() =>
              void run(async () => {
                const problem = ownNameProblem(value);
                if (problem) return void setError(problem);
                await setOwnNames(env(), [...(names ?? []), value]);
                setValue("");
                device.refresh();
              })
            }
          />
        </View>
      </View>
    </Card>
  );
}

/** Change the details of an account, or delete it. Delete keeps every transaction, only the account goes. */
function AccountEditor({ account, onClose }: { account: AccountItem; onClose: () => void }) {
  const device = useDevice();
  const [name, setName] = useState(account.name === account.institution ? "" : account.name);
  const [institution, setInstitution] = useState(account.institution);
  const [last4, setLast4] = useState(account.last4 ?? "");
  const [kind, setKind] = useState<"bank" | "card" | "wallet">(account.kind === "card" || account.kind === "wallet" ? account.kind : "bank");
  const [confirm, setConfirm] = useState(false);
  const [balance, setBalance] = useState("");
  const { error, setError, run } = useAction();
  const card = account.kind === "card";
  const env = () => ({ db: device.db!, engine: device.engine! });
  const saveBalance = () =>
    run(async () => {
      const paise = rupeesToPaise(balance);
      if (paise === null) return void setError("Enter the balance in rupees, for example 12500.50");
      await setAccountBalance(env(), account.id, paise, new Date(device.now()));
      setBalance("");
      device.refresh();
      onClose();
    });
  return (
    <View className="gap-3">
      <Card>
        <Text variant="title-md">{card ? "Owed on this card" : "Balance"}</Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          {card ? `Now ${formatINR(0 - (account.owedPaise ?? 0))}.` : account.balancePaise !== null && account.balanceDay ? `Now ${formatINR(account.balancePaise)}, worked out ${balanceSource(account)}.` : "No balance yet."} Type what your {card ? "card app shows as owed" : "bank app shows"} now. Every payment after it is added or taken away
        </Text>
        <View className="mt-2 gap-3">
          <TextField label={card ? "Owed now in rupees" : "Balance now in rupees"} value={balance} onChangeText={setBalance} keyboardType="decimal-pad" placeholder="12500.50" />
          <PrimaryButton label={card ? "Set what is owed" : "Set balance"} disabled={balance.trim().length === 0} onPress={() => void saveBalance()} />
          {account.balanceBasis === "set" ? (
            <SecondaryButton
              label={card ? "Work it out from the payments" : "Go back to the bank balance"}
              onPress={() => void run(async () => { await clearAccountBalance(env(), account.id); device.refresh(); onClose(); })}
            />
          ) : null}
        </View>
      </Card>
      <FilterChips options={KINDS} selected={kind} onSelect={setKind} />
      <TextField label="Bank or wallet name" value={institution} onChangeText={setInstitution} />
      <TextField label="Last 4 digits" value={last4} onChangeText={(v) => setLast4(v.replace(/\D/g, "").slice(0, 4))} keyboardType="number-pad" />
      <TextField label="Nickname (optional)" value={name} onChangeText={setName} placeholder="Salary account" />
      <FormError message={error} />
      <PrimaryButton
        label="Save changes"
        onPress={() => void run(async () => {
          if (LONG_NUMBER.test(institution) || LONG_NUMBER.test(name)) return void setError(NUMBER_WARNING);
          await updateAccount(env(), account.id, { institution, last4, kind, displayName: name });
          device.refresh();
          onClose();
        })}
      />
      {confirm ? (
        <Card>
          <Text variant="body-md">
            Delete this account? Its {account.transactions} transactions stay, without an account. If a message comes from it again it is not added back.
          </Text>
          <View className="mt-3 gap-3">
            <PrimaryButton label="Yes, delete the account" onPress={() => void run(async () => { await deleteAccount(env(), account.id); device.refresh(); onClose(); })} />
            <SecondaryButton label="Keep it" onPress={() => setConfirm(false)} />
          </View>
        </Card>
      ) : (
        <SecondaryButton label="Delete this account" onPress={() => setConfirm(true)} />
      )}
    </View>
  );
}

/** S8: the accounts the app knows. Only the last 4 digits are ever typed or stored (CLAUDE.md rule 4). */
export default function Accounts() {
  const device = useDevice();
  const { data: accounts } = useView((db, now) => accountList(db, monthOf(new Date(now).toISOString())));
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<"bank" | "card" | "wallet">("bank");
  const [institution, setInstitution] = useState("");
  const [last4, setLast4] = useState("");
  const [name, setName] = useState("");
  const [opening, setOpening] = useState("");
  const [editing, setEditing] = useState<AccountItem | null>(null);
  const { error, setError, run } = useAction();
  const found = accounts?.filter((a) => a.needsReview) ?? [];
  const mine = accounts?.filter((a) => !a.needsReview) ?? [];

  const save = () =>
    run(async () => {
      if (institution.trim().length < 2) return void setError("Enter the bank or wallet name");
      if (LONG_NUMBER.test(institution) || LONG_NUMBER.test(name)) return void setError(NUMBER_WARNING);
      if (!/^\d{4}$/.test(last4)) return void setError("Enter the last 4 digits");
      const paise = opening.trim() === "" ? null : rupeesToPaise(opening);
      if (opening.trim() !== "" && paise === null) return void setError("Enter the balance in rupees, for example 12500.50");
      const same = accounts?.some((a) => a.kind === kind && a.last4 === last4 && a.institution.toLowerCase() === institution.trim().toLowerCase());
      if (same) return void setError("This account is already added");
      const id = await device.engine!.upsert("accounts", { kind, institution: institution.trim(), last4, display_name: name.trim() || null, is_own: 1 });
      if (paise !== null) await setAccountBalance({ db: device.db!, engine: device.engine! }, id, paise, new Date(device.now()));
      setInstitution("");
      setLast4("");
      setName("");
      setOpening("");
      setAdding(false);
      device.refresh();
    });

  return (
    <SubScreen title="Accounts and UPI IDs">
      <Text variant="body-md" className="text-on-surface-variant">
        Tell the app which accounts, cards and UPI IDs are yours, so moves between them are not counted as spending. Only the last 4 digits are kept.
      </Text>
      {found.length > 0 ? (
        <>
          <Text variant="title-lg" accessibilityRole="header">
            Found from your messages
          </Text>
          <InfoBanner tone="info" text="The app added these from your bank messages. Keep the ones that are yours. Delete or change a wrong one" />
          {found.map((a) => (
            <Card key={a.id}>
              <Text variant="title-md">{a.name}</Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                {KINDS.find((k) => k.id === a.kind)?.label ?? a.kind}
                {a.last4 ? ` · ${maskLast4(a.last4)}` : ""} · {a.transactions} transactions
              </Text>
              <Balances a={a} />
              <View className="mt-3 gap-3">
                <PrimaryButton label="Keep" onPress={() => void run(async () => { await keepAccount({ db: device.db!, engine: device.engine! }, a.id); device.refresh(); })} />
                <SecondaryButton label="Change or delete" onPress={() => setEditing(a)} />
              </View>
            </Card>
          ))}
        </>
      ) : null}
      {accounts && mine.length === 0 && found.length === 0 ? (
        <EmptyState icon="account_balance" title="No accounts yet" text="Accounts are added when bank messages arrive, or add one yourself." />
      ) : (
        mine.map((a) => (
          <Card key={a.id}>
            <Text variant="title-md">{a.name}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {KINDS.find((k) => k.id === a.kind)?.label ?? a.kind}
              {a.last4 ? ` · ${maskLast4(a.last4)}` : ""} · {a.transactions} transactions{a.lastDay ? ` · latest ${formatDay(a.lastDay, true)}` : ""}
            </Text>
            <Balances a={a} />
            {a.upiIds.map((u) => (
              <Text key={u.id} variant="body-sm" className="text-on-surface-variant">
                UPI ID {maskUpi(u.value)}
              </Text>
            ))}
            {a.kind === "bank" ? <UpiAdder accountId={a.id} /> : null}
            <View className="mt-2 self-start">
              <SecondaryButton label="Change or delete" onPress={() => setEditing(a)} />
            </View>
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
          <TextField label={kind === "card" ? "Owed now in rupees (optional)" : "Balance now in rupees (optional)"} value={opening} onChangeText={setOpening} keyboardType="decimal-pad" placeholder="12500.50" />
          <FormError message={error} />
          <View className="gap-3">
            <PrimaryButton label="Save account" onPress={() => void save()} />
            <SecondaryButton label="Cancel" onPress={() => setAdding(false)} />
          </View>
        </Card>
      ) : (
        <PrimaryButton label="Add an account" onPress={() => setAdding(true)} />
      )}
      <OwnNames />
      <Sheet visible={editing !== null} title="Change or delete account" onClose={() => setEditing(null)}>
        {editing ? <AccountEditor key={editing.id} account={editing} onClose={() => setEditing(null)} /> : null}
      </Sheet>
    </SubScreen>
  );
}
