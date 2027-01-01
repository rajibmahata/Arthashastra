import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { runPipeline } from "@arthashastra/core/src/agents/pipeline";
import { ProcessHttpError, type ExcelMapping, type FileKind } from "@arthashastra/core/src/agents/process-api";
import { importPaymentList } from "@arthashastra/core/src/agents/payment-list";
import { importCas, importExcel, proposeExcel, saveMapping, savedMapping, NoMapping } from "@arthashastra/core/src/agents/portfolio";
import { AccountMismatch, importStatement, NeedAccount } from "@arthashastra/core/src/agents/statement";
import { accountList } from "@arthashastra/core/src/views/index";
import { Card, CasGuide, DashboardReady, FilterChips, FormError, HeroChip, Icon, IconTile, InfoBanner, PrimaryButton, SecondaryButton, StatementGuide, SubScreen, Text, TextField, ToggleRow } from "../components";
import { pickNamedFile, useAction } from "../lib/account";
import type { CasWay } from "../lib/cas-guide";
import { useDevice, useView } from "../lib/device";
import { firstLook } from "../lib/first-look";
import { formatDay, formatINR } from "../lib/format";
import { smsSupported } from "../lib/sms";

/** What the file is said to be. "any": the app finds out. */
type Kind = "any" | "statement" | "cas" | "payments" | "excel";
const FOUND: Record<FileKind, Kind> = { statement: "statement", cas: "cas", payments: "payments", assets: "excel" };
const FOUND_WORDS: Record<FileKind, string> = { statement: "a bank or card statement", cas: "a CAS", payments: "your own list of payments", assets: "your tracker of assets and loans" };
const ACCEPT = ".pdf,.csv,.tsv,.txt,.xls,.xlsx,.xlsm,.ods,.html,.htm,.xml,.zip";
const TITLE: Record<Kind, string> = { any: "Upload a file", payments: "Import your payment list", statement: "Upload a bank statement", cas: "Upload a CAS", excel: "Import your Excel tracker" };
const HELP: Record<Kind, string> = {
  any: "A bank or card statement, a CAS, your own list of payments or your tracker. The app finds out what it is. The file is read and forgotten: the server keeps nothing. If it has a password, type it here. It is used once and never saved.",
  payments: "A sheet with a date, what it was and an amount on each line. Income and expense columns, and a category column, are read too. Payments the app already has are not added twice.",
  statement: "A PDF, Excel, CSV, text or HTML statement from your bank or card. The file is read and forgotten: the server keeps nothing. If it has a password, type it here. It is used once and never saved.",
  cas: "A CAS is one free PDF that lists all your mutual funds and the shares in your demat account. Upload a new one each month to stay up to date. The file is read and forgotten. Its password is used once and never saved.",
  excel: "A spreadsheet of your fixed deposits, PPF, EPF and loans. The columns are matched once and remembered.",
};
const FIELD_WORDS: Record<string, string> = { name: "Name", value: "Current value", kind: "Type", maturity_on: "Maturity date", premium_due_on: "Premium due date", emi: "Monthly EMI" };

/** Plain words for what the server can say about a file. */
function uploadError(e: unknown, cas: boolean): string {
  if (e instanceof NoMapping) return "Choose how the columns match first";
  if (e instanceof ProcessHttpError) {
    switch (e.code) {
      case "password-required":
        return "This file needs a password. Tick the box and type it";
      case "wrong-password":
        return cas ? "That password does not open the file. From CDSL or NSDL it is your PAN in capital letters. From CAMS or KFintech it is the one you chose" : "That password does not open the file";
      case "unsupported-file":
        return "This file type is not supported. Use a PDF, Excel, CSV, text, HTML, ODS or ZIP file";
      case "picture-file":
        return "This is a photo or a picture. The app cannot read those. Use the PDF or Excel file from your bank";
      case "scanned-pdf":
        return "This PDF is a scan, so it has no text to read. Download the statement from your bank app or website instead";
      case "no-direction":
        return "This file does not say which amounts came in and which went out. If it is a credit card statement, turn on the switch above and try again";
      case "no-section":
        return "There is no other account in this file";
      case "missing-column":
      case "no-header":
      case "no-rows":
      case "unsupported-sheet":
        return "We could not find the columns. Check that the sheet has a header row";
      case "file-too-large":
        return "This file is too large";
      case "unreadable-cas":
        return "We could not read this as a CAS. Use the PDF just as it came from CDSL, NSDL, CAMS or KFintech";
      case "unsupported-cas":
        return "A CAS is a PDF. Choose the PDF from CDSL, NSDL, CAMS or KFintech";
      case "unreadable-statement":
        return "We could not read this statement. Try another format from your bank, such as Excel or CSV";
    }
    if (e.status === 401) return "Your sign in has ended. Go to Security, sign out, then sign in again";
    if (e.status === 429) return "Too many tries. Wait a minute and try again";
    if (e.status === 422) return "That file could not be used here. Try Any file in Sources, and the app will find out what it is";
  }
  return "Something went wrong. Check your connection and try again";
}

/** "1 holding", "2 holdings". */
const some = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const KINDS: Kind[] = ["any", "statement", "cas", "payments", "excel"];

const none = { show: () => undefined };

/** One form for each kind of file, so nothing chosen for one is carried over to another. */
export default function Upload() {
  const params = useLocalSearchParams<{ kind?: string; guide?: string }>();
  const kind: Kind = KINDS.find((k) => k === params.kind) ?? "statement";
  return <UploadForm key={kind} asked={kind} guided={params.guide === "1"} />;
}

/** `guided`: the first upload. It starts with how to get the file, and ends at the dashboard. */
function UploadForm({ asked, guided }: { asked: Kind; guided: boolean }) {
  const device = useDevice();
  const router = useRouter();
  const [guide, setGuide] = useState(guided);
  const { data: look } = useView((db) => firstLook(db));
  const { data: accounts } = useView((db) => accountList(db));
  const [file, setFile] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [found, setFound] = useState<FileKind | null>(null);
  const kind: Kind = asked === "any" && found ? FOUND[found] : asked;
  // Which account of a file with several: 0 is the one with the most lines.
  const [section, setSection] = useState(0);
  const [more, setMore] = useState(0);
  const [locked, setLocked] = useState(asked === "cas"); // a CAS always comes with one
  const [way, setWay] = useState<CasWay | null>(null);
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

  const choose = (f: { bytes: Uint8Array; name: string } | null) => {
    setFile(f);
    setFound(null);
    setProposal(null);
    setSection(0);
    setMore(0);
    setWarn(null);
    setConfirmMismatch(false);
    setError(null);
  };
  const again = () => {
    setResult(null);
    choose(null);
    setAccountId("auto");
    setCard(false);
  };
  /** The next account of the same file. Its header names the first one, so you say which account it is. */
  const nextAccount = () => {
    setResult(null);
    setSection(section + 1);
    setAccountId("");
    setCard(false);
    setWarn("Choose which account the next part of the file is for, or add it");
  };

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
        let as: Kind = kind;
        if (as === "any") {
          const is = await env.api.detect(request());
          setFound(is);
          as = FOUND[is];
        }
        if (as === "statement") {
          if (accountId === "") return void setError("Choose the account this statement is for");
          let chosen: string | null = accountId === "auto" ? null : accountId;
          if (accountId === "new") {
            const bank = newBank.trim();
            if (bank.length < 2) return void setError("Enter the bank name");
            if (!/^\d{4}$/.test(newLast4)) return void setError("Enter only the last 4 digits of the account");
            chosen = await device.engine.upsert("accounts", { kind: card ? "card" : "bank", institution: bank, last4: newLast4, is_own: 1, source: "manual" });
          }
          setWarn(null);
          const r = await importStatement(env, chosen, { ...request(), card, section }, { confirmMismatch });
          setConfirmMismatch(false);
          setMore(Math.max(0, r.otherAccounts - section));
          await finish([
            ...(r.accountAdded ? ["Added a new account from the statement. Check it in Accounts: you can keep, change or delete it"] : []),
            ...(r.otherAccounts > section ? [`This file holds ${some(r.otherAccounts - section, "more account")}. Use the button below to read the next one`] : []),
            `${some(r.lines, "line")} read, covering ${formatDay(r.periodFrom, true)} to ${formatDay(r.periodTo, true)}`,
            `${r.created} new, ${r.merged} matched a bank message, ${r.known} already here`,
          ]);
        } else if (as === "cas") {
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
        } else if (as === "payments") {
          const r = await importPaymentList(env, request());
          await finish([
            `${some(r.lines, "payment")} read, covering ${formatDay(r.periodFrom, true)} to ${formatDay(r.periodTo, true)}`,
            `${r.created} new, ${r.matched} matched a payment you already had, ${r.known} from this list before`,
          ]);
        } else {
          if (proposal) await saveMapping(env, proposal);
          const r = await importExcel(env, request()).catch((e: unknown) => {
            if (e instanceof NoMapping) return null; // none yet, or the one saved is for another sheet
            throw e;
          });
          if (r) {
            await finish([
              `${r.created} new, ${r.updated} changed, ${r.unchanged} unchanged`,
              ...(r.loans > 0 ? [`${some(r.loans, "loan")} counted as money you owe`] : []),
              `${some(r.skipped, "row")} skipped`,
              ...(r.unreadSheets.length > 0 ? [`These sheets have other columns and were not read: ${r.unreadSheets.join(", ")}`] : []),
            ]);
            return;
          }
          const p = await proposeExcel(env, request());
          setProposal(p.proposed);
          if (!p.proposed) setError("We could not find the columns. Check that the sheet has a header row");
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
        setError(uploadError(e, kind === "cas"));
      } finally {
        setPassword(""); // the password is never kept
      }
    });

  const back = guided ? "/" : "/sources";
  const open = (path: string) => (): void => router.replace(path as never);
  if (guide)
    return (
      <SubScreen title="Get the file from your bank" back={back}>
        <StatementGuide
          phone={smsSupported}
          onChoose={() =>
            void pickNamedFile(ACCEPT).then((f) => {
              if (!f) return;
              choose(f);
              setGuide(false);
            })
          }
        />
      </SubScreen>
    );
  if (guided && result && more === 0 && (kind === "statement" || kind === "payments") && look && look.payments > 0)
    return (
      <SubScreen title="Your dashboard is ready" back="/">
        <DashboardReady look={look} onOpen={open("/")} onAccounts={open("/accounts")} onAlerts={open("/notifications")} />
      </SubScreen>
    );
  return (
    <SubScreen title={guided ? "Upload a bank statement" : TITLE[asked]} back={back}>
      {result ? (
        <>
          <InfoBanner tone="success" text={asked === "any" && found ? `Read as ${FOUND_WORDS[found]}. Your records are updated` : "Done. Your records are updated"} />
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
          {more > 0 ? <SecondaryButton label="Read the next account in this file" onPress={nextAccount} /> : null}
          {guided ? <PrimaryButton label="See my dashboard" onPress={open("/")} /> : null}
          {guided ? <SecondaryButton label="Upload another file" onPress={again} /> : <PrimaryButton label="Upload another file" onPress={again} />}
        </>
      ) : (
        <>
          <View className="gap-3 overflow-hidden rounded-xl bg-primary-container p-5">
            <Text variant="title-lg" className="text-on-primary-container">
              {guided ? "Almost there" : TITLE[asked]}
            </Text>
            <Text variant="body-md" className="text-on-primary-container">
              {guided ? "Check the file below, then tap Read the file. If the file has a password, turn on the switch and type it." : HELP[asked]}
            </Text>
            <HeroChip text="Read once, never kept on the server" />
          </View>
          {asked === "cas" ? <CasGuide way={way} onWay={setWay} /> : null}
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
              <SecondaryButton label={file ? "Choose another file" : "Choose a file"} onPress={() => void pickNamedFile(ACCEPT).then((f) => f && choose(f))} />
            </View>
            </View>
          </Card>
          <ToggleRow icon="lock" title="The file has a password" value={locked} onChange={setLocked} />
          {locked ? <TextField label="File password" value={password} onChangeText={setPassword} secure icon="key" autoComplete="off" /> : null}
          {proposal ? (
            <Card>
              <Text variant="title-md">How the columns match</Text>
              {proposal.sheet ? (
                <Text variant="body-sm" className="text-on-surface-variant">
                  Sheet: {proposal.sheet}
                </Text>
              ) : null}
              {Object.entries(proposal.columns).map(([field, column]) => (
                <Text key={field} variant="body-md">
                  {FIELD_WORDS[field] ?? field}: {column}
                </Text>
              ))}
            </Card>
          ) : null}
          <FormError message={error} />
          <PrimaryButton label={proposal ? "Use these columns and import" : kind === "excel" && !hasMapping ? "Find the columns" : "Read the file"} loading={busy} disabled={!file} onPress={() => void go()} />
        </>
      )}
    </SubScreen>
  );
}
