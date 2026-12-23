import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { runPipeline } from "@arthashastra/core/src/agents/pipeline";
import { ProcessHttpError, type ExcelMapping } from "@arthashastra/core/src/agents/process-api";
import { importCas, importExcel, proposeExcel, saveMapping, savedMapping, NoMapping } from "@arthashastra/core/src/agents/portfolio";
import { AccountMismatch, importStatement, NeedAccount } from "@arthashastra/core/src/agents/statement";
import { accountList } from "@arthashastra/core/src/views/index";
import { Card, FilterChips, FormError, HeroChip, Icon, IconTile, InfoBanner, PrimaryButton, SecondaryButton, SubScreen, Text, TextField, ToggleRow } from "../components";
import { pickNamedFile, useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR } from "../lib/format";

type Kind = "statement" | "cas" | "excel";
const TITLE: Record<Kind, string> = { statement: "Upload a bank statement", cas: "Upload a CAS", excel: "Import your Excel tracker" };
const HELP: Record<Kind, string> = {
  statement: "A PDF, CSV or Excel statement from your bank. The file is read and forgotten: the server keeps nothing. If it has a password, type it here. It is used once and never saved.",
  cas: "The consolidated account statement for mutual funds and demat holdings. The file is read and forgotten. If it has a password, type it here. It is used once and never saved.",
  excel: "A spreadsheet of your fixed deposits, PPF, EPF and loans. The columns are matched once and remembered.",
};
const FIELD_WORDS: Record<string, string> = { name: "Name", value: "Current value", kind: "Type", maturity_on: "Maturity date", premium_due_on: "Premium due date" };

/** Plain words for what the server can say about a file. */
function uploadError(e: unknown): string {
  if (e instanceof NoMapping) return "Choose how the columns match first";
  if (e instanceof ProcessHttpError) {
    switch (e.code) {
      case "password-required":
        return "This file needs a password. Tick the box and type it";
      case "wrong-password":
        return "That password does not open the file";
      case "unsupported-file":
        return "This file type is not supported. Use a PDF, CSV or Excel file";
      case "file-too-large":
        return "This file is too large";
      case "unreadable-statement":
        return "We could not read this statement. Try the PDF from your bank app, or a CSV";
    }
    if (e.status === 401) return "Your sign in has ended. Go to Security, sign out, then sign in again";
    if (e.status === 429) return "Too many tries. Wait a minute and try again";
    if (e.status === 422) return "That file could not be used as this kind of statement";
  }
  return "Something went wrong. Check your connection and try again";
}

/** "1 holding", "2 holdings". */
const some = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const none = { show: () => undefined };

/** One form for each kind of file, so nothing chosen for one is carried over to another. */
export default function Upload() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const kind: Kind = params.kind === "cas" || params.kind === "excel" ? params.kind : "statement";
  return <UploadForm key={kind} kind={kind} />;
}

function UploadForm({ kind }: { kind: Kind }) {
  const device = useDevice();
  const { data: accounts } = useView((db) => accountList(db));
  const [file, setFile] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  // "auto" reads the account from the statement; "new" adds one by hand; otherwise an account id.
  const [accountId, setAccountId] = useState<string>("auto");
  const [newBank, setNewBank] = useState("");
  const [newLast4, setNewLast4] = useState("");
  const [warn, setWarn] = useState<string | null>(null);
  const [confirmMismatch, setConfirmMismatch] = useState(false);
  const [card, setCard] = useState(false);
  const [proposal, setProposal] = useState<ExcelMapping | null>(null);
  const [result, setResult] = useState<string[] | null>(null);
  const { busy, error, setError, run } = useAction();

  const hasMapping = !!device.db && savedMapping(device.db) !== null;
  const request = () => ({ file: file!.bytes, filename: file!.name, passwordProtected: locked, ...(locked && password ? { password } : {}) });

  const finish = async (lines: string[]) => {
    // Label, check and find patterns in what just arrived.
    await runPipeline(device.env!, none, device.now());
    device.refresh();
    void device.syncNow();
    setResult(lines);
  };

  const go = () =>
    run(async () => {
      if (!device.env || !device.engine || !device.db) throw new Error("Your data is still opening. Try again in a moment");
      if (!file) return void setError("Choose a file first");
      if (locked && !password) return void setError("Type the file password, or untick the box");
      try {
        const env = device.env;
        if (kind === "statement") {
          if (accountId === "") return void setError("Choose the account this statement is for");
          let chosen: string | null = accountId === "auto" ? null : accountId;
          if (accountId === "new") {
            const bank = newBank.trim();
            if (bank.length < 2) return void setError("Enter the bank name");
            if (!/^\d{4}$/.test(newLast4)) return void setError("Enter only the last 4 digits of the account");
            chosen = await device.engine.upsert("accounts", { kind: card ? "card" : "bank", institution: bank, last4: newLast4, is_own: 1, source: "manual" });
          }
          setWarn(null);
          const r = await importStatement(env, chosen, { ...request(), card }, { confirmMismatch });
          setConfirmMismatch(false);
          await finish([
            ...(r.accountAdded ? ["Added a new account from the statement. Check it in Accounts: you can keep, change or delete it"] : []),
            ...(r.otherAccounts > 0 ? [`This file also held ${r.otherAccounts === 1 ? "another account" : `${r.otherAccounts} other accounts`} (${r.otherLines} lines, such as a loan). ${r.otherAccounts === 1 ? "It was" : "They were"} not imported, because only the account with the most lines is read at a time`] : []),
            `${some(r.lines, "line")} read, covering ${formatDay(r.periodFrom, true)} to ${formatDay(r.periodTo, true)}`,
            `${r.created} new, ${r.merged} matched a bank message, ${r.known} already here`,
          ]);
        } else if (kind === "cas") {
          const r = await importCas(env, request());
          const bad = r.checks.filter((c) => !c.ok);
          await finish([
            `${some(r.instruments, "new fund or share", "new funds or shares")} found, ${some(r.holdingsUpdated, "holding")} updated`,
            `${some(r.newTransactions, "new transaction")}, ${r.knownTransactions} already here`,
            ...(r.valueAfterPaise !== r.valueBeforePaise || r.valueBeforePaise > 0
              ? [`Holdings are now worth ${formatINR(r.valueAfterPaise, { paise: true })}${r.valueBeforePaise > 0 ? `, before this statement ${formatINR(r.valueBeforePaise, { paise: true })}` : ""}`]
              : []),
            ...(r.checks.length === 0
              ? []
              : bad.length === 0
                ? [`Checked against the totals printed in the statement: all ${r.checks.length} match`]
                : [`Check the statement: ${bad.map((c) => c.label).join(", ")} did not match the printed total. Do not rely on those numbers yet`]),
            ...(r.holdingsOlder > 0 ? [`${some(r.holdingsOlder, "holding")} left alone, because what you have is newer`] : []),
            ...(r.holdingsNotListed > 0 ? [`${some(r.holdingsNotListed, "holding")} from earlier statements not in this one. Kept until you remove them`] : []),
          ]);
        } else if (savedMapping(device.db) || proposal) {
          if (proposal) await saveMapping(env, proposal);
          const r = await importExcel(env, request());
          await finish([`${r.created} new, ${r.updated} changed, ${r.unchanged} unchanged`, `${some(r.skipped, "row")} skipped`]);
        } else {
          const p = await proposeExcel(env, request());
          if (!p.proposed) return void setError("We could not find the columns. Check that the sheet has a header row");
          setProposal(p.proposed);
        }
      } catch (e) {
        if (e instanceof NeedAccount) {
          setWarn("We could not tell which account this statement is for. Choose one below, or add it. Nothing was imported yet");
          setAccountId(accounts && accounts.length > 0 ? "" : "new"); // never guess: the wrong account would get the payments
          return;
        }
        if (e instanceof AccountMismatch) {
          setWarn(`This statement looks like it is for an account ending ${e.hint.last4 ?? ""}, but you chose one ending ${e.chosenLast4}. Choose the right account, or import anyway`);
          setConfirmMismatch(true);
          return;
        }
        setError(uploadError(e));
      } finally {
        setPassword(""); // the password is never kept
      }
    });

  return (
    <SubScreen title={TITLE[kind]}>
      {result ? (
        <>
          <InfoBanner tone="success" text="Done. Your records are updated" />
          <Card>
            {result.map((l) => (
              <View key={l} className="flex-row items-start gap-2 py-1">
                <Icon name="check_circle" size={20} tone="success" />
                <Text variant="body-md" className="flex-1">
                  {l}
                </Text>
              </View>
            ))}
          </Card>
          <PrimaryButton label="Upload another file" onPress={() => { setResult(null); setFile(null); setProposal(null); }} />
        </>
      ) : (
        <>
          <View className="gap-3 overflow-hidden rounded-xl bg-primary-container p-5">
            <Text variant="title-lg" className="text-on-primary-container">
              {TITLE[kind]}
            </Text>
            <Text variant="body-md" className="text-on-primary-container">
              {HELP[kind]}
            </Text>
            <HeroChip text="Read once, never kept on the server" />
          </View>
          {kind === "statement" ? (
            <View className="gap-2">
              <Text variant="label-md" className="text-on-surface-variant">
                Which account is this for?
              </Text>
              <FilterChips
                options={[
                  { id: "auto", label: "Read it from the statement" },
                  ...(accounts ?? []).map((a) => ({ id: a.id, label: a.last4 ? `${a.name} xx${a.last4}` : a.name })),
                  { id: "new", label: "Add a new account" },
                ]}
                selected={accountId}
                onSelect={(id) => {
                  setAccountId(id);
                  setConfirmMismatch(false);
                  setWarn(null);
                }}
              />
              {accountId === "auto" ? (
                <Text variant="body-sm" className="text-on-surface-variant">
                  The bank and the last 4 digits are read from the top of the statement, and the account is added for you if it is new. You can keep, change or delete it later in Accounts. Only the last 4 digits are kept
                </Text>
              ) : null}
              {accountId === "new" ? (
                <>
                  <TextField label="Bank name" value={newBank} onChangeText={setNewBank} icon="account_balance" autoComplete="off" />
                  <TextField label="Last 4 digits" value={newLast4} onChangeText={(t) => setNewLast4(t.replace(/\D/g, "").slice(0, 4))} icon="key" keyboardType="number-pad" autoComplete="off" />
                </>
              ) : null}
              {warn ? <InfoBanner tone="warning" text={warn} /> : null}
              <ToggleRow icon="credit_card" title="This is a credit card statement" sub="Amounts without Dr or Cr are purchases" value={card} onChange={setCard} />
            </View>
          ) : null}
          <Card>
            <View className="items-center gap-2 rounded-lg border-2 border-dashed border-outline-variant p-4">
              <IconTile icon="upload_file" tone="teal" size={56} />
              <Text variant="title-md">{file ? file.name : "No file chosen"}</Text>
            <View className="mt-2 self-center">
              <SecondaryButton label={file ? "Choose another file" : "Choose a file"} onPress={() => void pickNamedFile(kind === "excel" ? ".xlsx,.xlsm" : ".pdf,.csv,.xlsx").then((f) => f && (setFile(f), setProposal(null)))} />
            </View>
            </View>
          </Card>
          {kind !== "excel" || proposal === null ? (
            <>
              {kind !== "excel" ? <ToggleRow icon="lock" title="The file has a password" value={locked} onChange={setLocked} /> : null}
              {locked ? <TextField label="File password" value={password} onChangeText={setPassword} secure icon="key" autoComplete="off" /> : null}
            </>
          ) : (
            <Card>
              <Text variant="title-md">How the columns match</Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                Sheet: {proposal.sheet}
              </Text>
              {Object.entries(proposal.columns).map(([field, column]) => (
                <Text key={field} variant="body-md">
                  {FIELD_WORDS[field] ?? field}: {column}
                </Text>
              ))}
            </Card>
          )}
          <FormError message={error} />
          <PrimaryButton label={kind === "excel" && proposal ? "Use these columns and import" : kind === "excel" && !hasMapping ? "Find the columns" : "Read the file"} loading={busy} disabled={!file} onPress={() => void go()} />
        </>
      )}
    </SubScreen>
  );
}
