import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ACCOUNT_KINDS, deleteAccount, keepAccount, removeUpiId, saveUpiId, updateAccount, type AccountChanges, type AccountKind } from "@arthashastra/core/src/agents/accounts";
import { askBalance, balanceCheck, clearAccountBalance, rupeesToPaise, setAccountBalance } from "@arthashastra/core/src/agents/balances";
import { CASH_INSTITUTION } from "@arthashastra/core/src/agents/cash";
import { ownNameProblem, ownNames, setOwnNames } from "@arthashastra/core/src/agents/own-name";
import { bankContact } from "@arthashastra/core/src/banks";
import { accountList, maskUpi, monthOf, type AccountItem } from "@arthashastra/core/src/views/index";
import { BalanceWays, Card, EditTile, EmptyState, FilterChips, FormError, Hero, HeroChip, Icon, IconTile, InfoBanner, Money, NavRow, PrimaryButton, SecondaryButton, SectionHeader, Sheet, StatusChip, SubScreen, Text, TextField, type IconName } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR, maskLast4 } from "../lib/format";
import { backTarget } from "../lib/nav";
import { hasSmsPermission } from "../lib/sms";
import { useOnReturn } from "../lib/use-on-return";

const KIND: Record<AccountKind, { label: string; icon: IconName }> = {
  bank: { label: "Bank account", icon: "account_balance" },
  card: { label: "Credit card", icon: "credit_card" },
  wallet: { label: "Wallet", icon: "wallet" },
};
const KINDS = ACCOUNT_KINDS.map((id) => ({ id, label: KIND[id].label }));
const kindOf = (a: AccountItem): AccountKind => (a.kind === "card" || a.kind === "wallet" ? a.kind : "bank");
/** A run of 6 or more digits in a name looks like a full account number, which must never be kept (CLAUDE.md rule 4). */
const LONG_NUMBER = /\d[\s-]?\d[\s-]?\d[\s-]?\d[\s-]?\d[\s-]?\d/;
const NUMBER_WARNING = "Do not type an account number here. Use a name and the last 4 digits only";
const BAD_AMOUNT = "Enter the balance in rupees, for example 12500.50";
/** How often new messages are looked for while a reply is awaited, and for how long at most. */
const LOOK_MS = 6_000;
const LOOKS = 40;

function useEnv() {
  const device = useDevice();
  return { device, env: () => ({ db: device.db!, engine: device.engine! }) };
}

/** Where the figure comes from, in plain words. */
function balanceSource(a: AccountItem): string {
  if (a.kind === "card") return a.balanceDay ? `You set it on ${formatDay(a.balanceDay)}. Payments after it are counted` : "Worked out from the payments the app knows";
  if (a.balancePaise === null || !a.balanceDay) return "Check it with your bank, or type it";
  const from = a.balanceBasis === "set" ? `You set it on ${formatDay(a.balanceDay)}` : `From your bank on ${formatDay(a.balanceDay)}`;
  return a.balanceSince === 0 ? from : `${from}, with ${a.balanceSince} ${a.balanceSince === 1 ? "payment" : "payments"} after it`;
}

/** While you wait for the reply of the bank, look for it. */
function useReply(waiting: boolean): void {
  const { readMessages } = useDevice();
  useEffect(() => {
    if (!waiting) return;
    let left = LOOKS;
    const timer = setInterval(() => {
      left -= 1;
      if (left <= 0) clearInterval(timer);
      void readMessages();
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [waiting, readMessages]);
}

/** One account: its balance, the ways to renew it, and every detail, each changed where it stands. */
function AccountCard({ a, readsReply }: { a: AccountItem; readsReply: boolean }) {
  const { device, env } = useEnv();
  const { error, run } = useAction();
  const [asking, setAsking] = useState(false);
  const [typing, setTyping] = useState(false);
  const [addingUpi, setAddingUpi] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { data: check } = useView((db, now) => balanceCheck(db, a.id, now), [a.id]);
  const kind = kindOf(a);
  const card = kind === "card";
  const paise = card ? 0 - (a.owedPaise ?? 0) : a.balancePaise;
  useReply(check === "waiting" && readsReply);
  const change = async (changes: AccountChanges): Promise<void> => {
    if (LONG_NUMBER.test(changes.institution ?? "") || LONG_NUMBER.test(changes.displayName ?? "")) throw new Error(NUMBER_WARNING);
    await updateAccount(env(), a.id, changes);
    device.refresh();
  };
  const saveBalance = async (typed: string): Promise<void> => {
    const value = rupeesToPaise(typed);
    if (value === null) throw new Error(BAD_AMOUNT);
    await setAccountBalance(env(), a.id, value, new Date(device.now()));
    device.refresh();
    setTyping(false);
  };
  const upi = async (work: Promise<void>): Promise<void> => {
    await work;
    setAddingUpi(false);
    device.refresh();
  };
  return (
    <Card>
      <View className="gap-3">
        <View className="flex-row items-center gap-3">
          <IconTile icon={KIND[kind].icon} tone={card ? "brown" : "teal"} />
          <View className="flex-1">
            <Text variant="title-md">{a.name}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {[KIND[kind].label, a.last4 ? maskLast4(a.last4) : null].filter(Boolean).join(" · ")}
            </Text>
          </View>
          {a.needsReview ? <StatusChip text="New" tone="warn" /> : null}
        </View>
        <View>
          <Text variant="label-md" className="text-on-surface-variant">
            {card ? "Owed on this card" : "Balance now"}
          </Text>
          {paise === null ? <Text variant="headline-md">No balance yet</Text> : <Money text={formatINR(paise)} variant="headline-lg" />}
          <Text variant="body-sm" className="text-on-surface-variant">
            {balanceSource(a)}
          </Text>
          {a.movedOutPaise > 0 || a.movedInPaise > 0 ? (
            <Text variant="body-sm" className="text-on-surface-variant">
              This month, between your accounts:{a.movedOutPaise > 0 ? ` ${formatINR(a.movedOutPaise)} sent` : ""}
              {a.movedOutPaise > 0 && a.movedInPaise > 0 ? " and" : ""}
              {a.movedInPaise > 0 ? ` ${formatINR(a.movedInPaise)} received` : ""}. Not spending
            </Text>
          ) : null}
        </View>
        {check === "answered" ? <InfoBanner tone="success" text="Your bank replied. The balance is up to date" /> : null}
        {check === "waiting" ? <InfoBanner text={readsReply ? "Waiting for the SMS of your bank. The balance changes by itself when it comes. If it does not, type it" : "When the SMS of your bank comes, type the balance here"} /> : null}
        {typing ? (
          <TypeBalance card={card} onSave={saveBalance} onClose={() => setTyping(false)} />
        ) : (
          <View className="gap-2">
            <View className="flex-row gap-2">
              {kind === "bank" ? <View className="flex-1"><PrimaryButton label="Check balance" onPress={() => setAsking(true)} /></View> : null}
              <View className="flex-1"><SecondaryButton label={card ? "Set what is owed" : "Set balance"} onPress={() => setTyping(true)} /></View>
            </View>
            {a.balanceBasis === "set" ? (
              <Pressable accessibilityRole="button" onPress={() => void run(async () => { await clearAccountBalance(env(), a.id); device.refresh(); })} className="min-h-[44px] flex-row items-center justify-center gap-2">
                <Icon name="undo" size={18} tone="primary" />
                <Text variant="label-lg" className="text-primary">
                  {card ? "Work it out from the payments" : "Go back to the bank balance"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        )}
        <View className="flex-row flex-wrap gap-2">
          <EditTile label="Nickname" shown={a.name === a.institution ? "Add one" : a.name} value={a.name === a.institution ? "" : a.name} placeholder="Salary account" onSave={(v) => change({ displayName: v })} />
          <EditTile label="Last 4 digits" shown={a.last4 ?? "Add them"} value={a.last4 ?? ""} number="digits" placeholder="1234" onSave={(v) => change({ last4: v })} />
          <EditTile label="Bank or wallet" field="Bank or wallet name" shown={a.institution} value={a.institution} onSave={(v) => change({ institution: v })} />
          <KindTile kind={kind} onPick={(k) => run(() => change({ kind: k }))} />
          {card ? null : a.upiIds.map((u) => (
            <EditTile key={u.id} wide label="UPI ID" shown={maskUpi(u.value)} value={u.value} placeholder="name@bank" onSave={(v) => upi(saveUpiId(env(), a.id, v, u.id))} onRemove={() => upi(removeUpiId(env(), u.id))} />
          ))}
        </View>
        {card ? null : addingUpi ? (
          <NewUpi onSave={(v) => upi(saveUpiId(env(), a.id, v))} onClose={() => setAddingUpi(false)} />
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setAddingUpi(true)} className="min-h-[48px] flex-row items-center gap-2 rounded-md border border-dashed border-outline-variant px-3 active:bg-surface-container-low">
            <Icon name="alternate_email" size={18} tone="primary" />
            <Text variant="label-lg" className="text-primary">
              Add a UPI ID
            </Text>
          </Pressable>
        )}
        <FormError message={error} />
        {confirm ? (
          <View className="gap-3 rounded-md bg-surface-container-low p-3">
            <Text variant="body-md">
              Delete this account? Its {a.transactions} transactions stay, without an account. If a message comes from it again it is not added back.
            </Text>
            <PrimaryButton label="Yes, delete the account" onPress={() => void run(async () => { await deleteAccount(env(), a.id); device.refresh(); })} />
            <SecondaryButton label="Do not delete" onPress={() => setConfirm(false)} />
          </View>
        ) : (
          <View className="gap-2">
            {a.needsReview ? <PrimaryButton label="Keep" icon="check" onPress={() => void run(async () => { await keepAccount(env(), a.id); device.refresh(); })} /> : null}
            <View className="flex-row items-center justify-between gap-2 border-t border-surface-container-high pt-1">
              <Text variant="body-sm" className="flex-1 text-on-surface-variant">
                {a.transactions} {a.transactions === 1 ? "transaction" : "transactions"}
                {a.lastDay ? `, latest ${formatDay(a.lastDay, true)}` : ""}
              </Text>
              <Pressable accessibilityRole="button" onPress={() => setConfirm(true)} className="min-h-[44px] justify-center px-2">
                <Text variant="label-lg" className="text-error">
                  Delete account
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>
      <Sheet visible={asking} title={`Check ${a.name}`} onClose={() => setAsking(false)}>
        <BalanceWays
          bank={bankContact(a.institution)}
          readsReply={readsReply}
          onAsk={() => { askBalance(device.db!, a.id, new Date(device.now())); setAsking(false); device.refresh(); }}
          onType={() => { setAsking(false); setTyping(true); }}
        />
      </Sheet>
    </Card>
  );
}

/** Bank account, credit card or wallet: a tap shows the three, and one more picks. */
function KindTile({ kind, onPick }: { kind: AccountKind; onPick: (kind: AccountKind) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Pressable accessibilityRole="button" accessibilityHint="Change it" onPress={() => setOpen(true)} className="min-h-[60px] min-w-[46%] flex-1 flex-row items-center gap-2 rounded-md bg-surface-container-low px-3 py-2 active:bg-surface-container-high">
        <View className="flex-1">
          <Text variant="label-md" className="text-on-surface-variant">
            Type
          </Text>
          <Text variant="body-md">{KIND[kind].label}</Text>
        </View>
        <Icon name="edit" size={16} />
      </Pressable>
    );
  return (
    <View className="w-full gap-2 rounded-md bg-surface-container-low p-3">
      <Text variant="label-md" className="text-on-surface-variant">
        Type
      </Text>
      <FilterChips options={KINDS} selected={kind} onSelect={(k) => { setOpen(false); if (k !== kind) void onPick(k); }} />
    </View>
  );
}

/** A field that opens under a button, with Save and Cancel. */
function InlineField({ label, save, placeholder, money, hint, onSave, onClose }: { label: string; save: string; placeholder: string; money?: boolean; hint?: string; onSave: (typed: string) => Promise<void>; onClose: () => void }) {
  const [typed, setTyped] = useState("");
  const { busy, error, run } = useAction();
  const go = () => void run(() => onSave(typed));
  return (
    <View className="gap-3 rounded-md bg-surface-container-low p-3">
      <TextField autoFocus label={label} value={typed} onChangeText={setTyped} placeholder={placeholder} keyboardType={money ? "decimal-pad" : "default"} onSubmit={go} error={error ?? undefined} />
      {hint ? <Text variant="body-sm" className="text-on-surface-variant">{hint}</Text> : null}
      <View className="flex-row flex-wrap gap-2">
        <PrimaryButton label={save} loading={busy} disabled={typed.trim().length === 0} onPress={go} />
        <SecondaryButton label="Cancel" onPress={onClose} />
      </View>
    </View>
  );
}

const TypeBalance = ({ card, onSave, onClose }: { card: boolean; onSave: (typed: string) => Promise<void>; onClose: () => void }) => (
  <InlineField money label={card ? "Owed now in rupees" : "Balance now in rupees"} save="Save balance" placeholder="12500.50" hint="Every payment after now is added or taken away" onSave={onSave} onClose={onClose} />
);
const NewUpi = ({ onSave, onClose }: { onSave: (typed: string) => Promise<void>; onClose: () => void }) => <InlineField label="New UPI ID" save="Add UPI ID" placeholder="name@bank" onSave={onSave} onClose={onClose} />;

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

/** S8: the accounts the app knows. Only the last 4 digits are ever typed or stored (CLAUDE.md rule 4). */
export default function Accounts() {
  const { device, env } = useEnv();
  const router = useRouter();
  const { account, from } = useLocalSearchParams<{ account?: string; from?: string }>();
  const { data: accounts } = useView((db, now) => accountList(db, monthOf(new Date(now).toISOString())));
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<AccountKind>("bank");
  const [institution, setInstitution] = useState("");
  const [last4, setLast4] = useState("");
  const [name, setName] = useState("");
  const [opening, setOpening] = useState("");
  const [readsReply, setReadsReply] = useState(false);
  useOnReturn(() => void hasSmsPermission().then(setReadsReply));
  const { error, setError, run } = useAction();
  const isCash = (a: AccountItem) => a.kind === "wallet" && a.institution === CASH_INSTITUTION && a.last4 === null;
  const known = accounts?.filter((a) => !isCash(a)) ?? [];
  const opened = known.find((a) => a.id === account); // opened from a payment: this one comes first
  const found = known.filter((a) => a.needsReview && a !== opened);
  const mine = known.filter((a) => !a.needsReview && a !== opened);
  const withMoney = known.filter((a) => a.balancePaise !== null);
  const missing = known.filter((a) => a.kind !== "card" && a.balancePaise === null).length;
  const owed = known.reduce((sum, a) => sum + (a.owedPaise ?? 0), 0);

  const save = () =>
    run(async () => {
      if (institution.trim().length < 2) return void setError("Enter the bank or wallet name");
      if (LONG_NUMBER.test(institution) || LONG_NUMBER.test(name)) return void setError(NUMBER_WARNING);
      if (!/^\d{4}$/.test(last4)) return void setError("Enter the last 4 digits");
      const paise = opening.trim() === "" ? null : rupeesToPaise(opening);
      if (opening.trim() !== "" && paise === null) return void setError(BAD_AMOUNT);
      const same = accounts?.some((a) => a.kind === kind && a.last4 === last4 && a.institution.toLowerCase() === institution.trim().toLowerCase());
      if (same) return void setError("This account is already added");
      const id = await device.engine!.upsert("accounts", { kind, institution: institution.trim(), last4, display_name: name.trim() || null, is_own: 1 });
      if (paise !== null) await setAccountBalance(env(), id, paise, new Date(device.now()));
      setInstitution("");
      setLast4("");
      setName("");
      setOpening("");
      setAdding(false);
      device.refresh();
    });

  return (
    <SubScreen title="Accounts and UPI IDs" back={backTarget(from, "/sources")}>
      {known.length > 0 ? (
        <Hero
          label="In your accounts now"
          value={withMoney.length > 0 ? formatINR(withMoney.reduce((sum, a) => sum + a.balancePaise!, 0)) : "No balance yet"}
          sub={missing > 0 && withMoney.length > 0 ? `${missing} ${missing === 1 ? "account has" : "accounts have"} no balance yet` : undefined}
        >
          <View className="flex-row flex-wrap gap-2">
            <HeroChip text={`${known.length} ${known.length === 1 ? "account" : "accounts"}`} />
            {owed > 0 ? <HeroChip text={`${formatINR(0 - owed)} owed on cards`} /> : null}
          </View>
        </Hero>
      ) : null}
      <Text variant="body-md" className="text-on-surface-variant">
        Tap any detail to change it. Moves between these accounts are not counted as spending. Only the last 4 digits are kept.
      </Text>
      {opened ? (
        <>
          <SectionHeader title="The account you opened" />
          <AccountCard key={opened.id} a={opened} readsReply={readsReply} />
        </>
      ) : null}
      {found.length > 0 ? (
        <>
          <SectionHeader title="Found from your messages" />
          <InfoBanner tone="info" text="Keep the ones that are yours. Delete or change a wrong one" />
          {found.map((a) => <AccountCard key={a.id} a={a} readsReply={readsReply} />)}
        </>
      ) : null}
      {accounts && known.length === 0 ? <EmptyState icon="account_balance" title="No accounts yet" text="Accounts are added when bank messages arrive, or add one yourself." /> : null}
      {mine.length > 0 ? <SectionHeader title={opened ? "Your other accounts" : "Your accounts"} /> : null}
      {mine.map((a) => <AccountCard key={a.id} a={a} readsReply={readsReply} />)}
      {accounts?.some(isCash) ? (
        <Card>
          <NavRow icon="payments" title="Cash" sub="Cash in hand and cash spends" onPress={() => router.replace("/cash")} />
        </Card>
      ) : null}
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
        <PrimaryButton label="Add an account" icon="add" onPress={() => setAdding(true)} />
      )}
      <OwnNames />
    </SubScreen>
  );
}
