import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { runPipeline } from "@arthashastra/core/src/agents/pipeline";
import { ProcessHttpError, type ExcelMapping } from "@arthashastra/core/src/agents/process-api";
import { importCas, importExcel, proposeExcel, saveMapping, savedMapping, NoMapping } from "@arthashastra/core/src/agents/portfolio";
import { importStatement } from "@arthashastra/core/src/agents/statement";
import { accountList } from "@arthashastra/core/src/views/index";
import { Card, FilterChips, FormError, InfoBanner, PrimaryButton, SecondaryButton, SubScreen, Text, TextField, ToggleRow } from "../components";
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
    if (e.status === 401) return "Your sign in has expired. Lock the app, unlock it again and retry";
    if (e.status === 429) return "Too many tries. Wait a minute and try again";
    if (e.status === 422) return "That file could not be used as this kind of statement";
  }
  return "Something went wrong. Check your connection and try again";
}

const none = { show: () => undefined };

export default function Upload() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const kind: Kind = params.kind === "cas" || params.kind === "excel" ? params.kind : "statement";
  const device = useDevice();
  const { data: accounts } = useView((db) => accountList(db));
  const [file, setFile] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [accountId, setAccountId] = useState<string | null>(null);
  const [card, setCard] = useState(false);
  const [proposal, setProposal] = useState<ExcelMapping | null>(null);
  const [result, setResult] = useState<string[] | null>(null);
  const { busy, error, setError, run } = useAction();

  const hasMapping = !!device.db && savedMapping(device.db) !== null;
  const chosen = accountId ?? accounts?.[0]?.id ?? null;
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
          if (!chosen) return void setError("Add an account first, so the lines know where they belong");
          const r = await importStatement(env, chosen, { ...request(), card });
          await finish([
            `${r.lines} lines read, covering ${formatDay(r.periodFrom, true)} to ${formatDay(r.periodTo, true)}`,
            `${r.created} new, ${r.merged} matched a bank message, ${r.known} were already here`,
          ]);
        } else if (kind === "cas") {
          const r = await importCas(env, request());
          const bad = r.checks.filter((c) => !c.ok);
          await finish([
            `${r.instruments} new funds or shares found, ${r.holdingsUpdated} holdings updated`,
            `${r.newTransactions} new transactions, ${r.knownTransactions} were already here`,
            ...(r.valueAfterPaise !== r.valueBeforePaise || r.valueBeforePaise > 0
              ? [`Holdings are now worth ${formatINR(r.valueAfterPaise, { paise: true })}${r.valueBeforePaise > 0 ? `, before this statement ${formatINR(r.valueBeforePaise, { paise: true })}` : ""}`]
              : []),
            ...(r.checks.length === 0
              ? []
              : bad.length === 0
                ? [`Checked against the totals printed in the statement: all ${r.checks.length} match`]
                : [`Check the statement: ${bad.map((c) => c.label).join(", ")} did not match the printed total. Do not rely on those numbers yet`]),
            ...(r.holdingsOlder > 0 ? [`${r.holdingsOlder} holdings were older than what you have and were left alone`] : []),
            ...(r.holdingsNotListed > 0 ? [`${r.holdingsNotListed} holdings from earlier statements are not in this one. They are kept until you remove them`] : []),
          ]);
        } else if (savedMapping(device.db) || proposal) {
          if (proposal) await saveMapping(env, proposal);
          const r = await importExcel(env, request());
          await finish([`${r.created} new, ${r.updated} changed, ${r.unchanged} unchanged`, `${r.skipped} rows skipped`]);
        } else {
          const p = await proposeExcel(env, request());
          if (!p.proposed) return void setError("We could not find the columns. Check that the sheet has a header row");
          setProposal(p.proposed);
        }
      } catch (e) {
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
              <Text key={l} variant="body-md">
                {l}
              </Text>
            ))}
          </Card>
          <PrimaryButton label="Upload another file" onPress={() => { setResult(null); setFile(null); setProposal(null); }} />
        </>
      ) : (
        <>
          <Text variant="body-md" className="text-on-surface-variant">
            {HELP[kind]}
          </Text>
          {kind === "statement" ? (
            accounts && accounts.length > 0 ? (
              <View className="gap-2">
                <Text variant="label-md" className="text-on-surface-variant">
                  Which account is this for?
                </Text>
                <FilterChips options={accounts.map((a) => ({ id: a.id, label: a.last4 ? `${a.name} xx${a.last4}` : a.name }))} selected={chosen ?? ""} onSelect={setAccountId} />
                <ToggleRow icon="credit_card" title="This is a credit card statement" sub="Amounts without Dr or Cr are purchases" value={card} onChange={setCard} />
              </View>
            ) : (
              <InfoBanner tone="warning" text="Add an account first, so the lines know where they belong" />
            )
          ) : null}
          <Card>
            <Text variant="title-md">{file ? file.name : "No file chosen"}</Text>
            <View className="mt-2 self-start">
              <SecondaryButton label={file ? "Choose another file" : "Choose a file"} onPress={() => void pickNamedFile(kind === "excel" ? ".xlsx,.xlsm" : ".pdf,.csv,.xlsx").then((f) => f && (setFile(f), setProposal(null)))} />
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
