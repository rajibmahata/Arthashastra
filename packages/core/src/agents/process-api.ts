/** Client of the stateless /process/* endpoints. The server keeps nothing it receives. */

export interface SmsIn {
  sender: string;
  body: string;
  received_at: string;
}

export interface ParsedTxn {
  amount_paise: number;
  direction: "debit" | "credit";
  mode: string;
  account_last4: string | null;
  account_kind: "bank" | "card";
  counterparty_raw: string | null;
  ref_no: string | null;
  balance_after_paise: number | null;
  occurred_at: string;
  codes: string[];
  /** A card message says whether it is a debit card (it belongs to a bank account) or a credit card. Older servers send none. */
  card_type?: "debit" | "credit" | null;
}

export interface SmsResult {
  index: number;
  status: "parsed" | "ignored" | "failed" | "filtered";
  reason: string | null;
  transaction: ParsedTxn | null;
}

export interface StatementLineIn {
  index: number;
  occurred_at: string;
  narration: string;
  amount_paise: number;
  direction: "debit" | "credit";
  balance_after_paise: number | null;
  ref_no: string | null;
  mode: string;
  counterparty_raw: string | null;
  codes: string[];
}

/** Which account a statement is for, read from its header. Only the bank name and the last 4 digits. */
export interface StatementAccountHint {
  bank: string | null;
  last4: string | null;
  kind: "bank" | "card";
}

export interface StatementResult {
  /** Absent from an older server: then the owner picks the account. */
  account_hint?: StatementAccountHint;
  lines: StatementLineIn[];
  period_from: string;
  period_to: string;
  /** Other accounts in the same file (a loan next to savings): counted, not imported. Absent from an older server. */
  other_sections?: number;
  other_lines?: number;
}

/** A line of your own payment list, with the category your word for it stands for. */
export interface PaymentLineIn extends StatementLineIn {
  category_key: string | null;
}

export interface PaymentsResult {
  lines: PaymentLineIn[];
  period_from: string;
  period_to: string;
}

/** What an uploaded file is: a bank or card statement, a CAS, your own payment list, or your tracker of assets and loans. */
export type FileKind = "statement" | "cas" | "payments" | "assets";

export interface StatementRequest {
  /** Raw bytes on every platform. A Blob also works (browser and tests), but Android's JavaScript engine cannot make a Blob from bytes. */
  file: Blob | Uint8Array;
  filename: string;
  /** The user said the file is password protected. */
  passwordProtected: boolean;
  /** Used to open the file and dropped. Never stored or logged. */
  password?: string;
  /** A card statement: an amount without a Dr or Cr mark is a purchase. */
  card?: boolean;
  /** For a file with several accounts: 0 (or absent) is the one with the most lines, 1 the next. */
  section?: number;
}

export interface ClassifyItem {
  ref: string;
  counterparty: string | null;
  direction: "debit" | "credit";
  amount_paise: number;
  mode: string;
  codes: string[];
  counterparty_hmac: string;
  counterparty_kind?: string | null;
  own_payment_id_kind?: "card" | "wallet" | "upi" | null;
  counterparty_is_own_bank?: boolean;
  day_of_month?: number;
  recurring_kind?: string | null;
  same_amount_as_series?: boolean;
}

export interface UserRuleSnapshot {
  id: string;
  priority: number;
  flow_type: string;
  category_key: string;
  conditions: unknown;
}

export interface LabelResult {
  flow_type: string;
  category_key: string;
  confidence: number;
  rule_id: string;
  label_source: string;
  merchant: string | null;
}

export interface TrainExample {
  text: string;
  mode: string;
  direction: "debit" | "credit";
  amount_bucket: number;
  codes: string[];
  label: string;
}

export interface TrainResult {
  trained: boolean;
  reason: string | null;
  weights: Record<string, unknown> | null;
  eval_accuracy: number | null;
}

export interface CasInstrument {
  key: string;
  isin: string | null;
  amfi: string | null;
  name: string;
  kind: "mutual_fund" | "equity" | "bond" | "nps";
}

export interface CasHolding {
  instrument_key: string;
  folio_last4: string | null;
  units: string;
  nav: string;
  value_paise: number;
  as_of: string | null;
}

export interface CasTxn {
  instrument_key: string;
  folio_last4: string | null;
  date: string;
  kind: string;
  units: string | null;
  amount_paise: number | null;
  nav: string | null;
}

/** A total the statement prints, against what was read from it (integer paise). */
export interface CasCheck {
  label: string;
  printed_paise: number;
  read_paise: number;
}

export interface CasResult {
  source: string;
  cas_type: string | null;
  period_from: string;
  period_to: string;
  instruments: CasInstrument[];
  holdings: CasHolding[];
  transactions: CasTxn[];
  warning_count: number;
  /** Older servers send none. */
  checks?: CasCheck[];
}

export interface FileRequest {
  /** Raw bytes on every platform (see StatementRequest). */
  file: Blob | Uint8Array;
  filename: string;
  passwordProtected: boolean;
  password?: string;
}

export interface ExcelMapping {
  sheet: string;
  header_row: number;
  columns: Record<string, string>;
  default_kind?: string;
}

export interface ExcelAsset {
  name: string;
  kind: string;
  value_paise: number;
  maturity_on: string | null;
  premium_due_on: string | null;
  /** Loans only. Absent from an older server. */
  emi_paise?: number | null;
}

export interface ExcelResult {
  sheets: { name: string; header_row: number; columns: string[] }[] | null;
  proposed: ExcelMapping | null;
  assets: ExcelAsset[] | null;
  skipped: number;
  /** Sheets with rows that could not be matched to columns. Absent from an older server. */
  unread_sheets?: string[];
}

export interface ProcessApi {
  cas(req: FileRequest): Promise<CasResult>;
  /** Without a mapping: sheets and a proposed mapping. With one: the assets. */
  excel(req: FileRequest & { mapping?: ExcelMapping }): Promise<ExcelResult>;
  /** Layers 1 to 5 of the rule engine. At most 500 per call. */
  classify(items: ClassifyItem[], userRules: UserRuleSnapshot[]): Promise<{ ref: string; label: LabelResult | null }[]>;
  /** Fit a model on labelled examples; the server keeps nothing. */
  train(examples: TrainExample[]): Promise<TrainResult>;
  /** At most 500 messages per call. */
  sms(messages: SmsIn[]): Promise<SmsResult[]>;
  statement(req: StatementRequest): Promise<StatementResult>;
  /** Your own list of payments (date, what, amount). */
  payments(req: FileRequest): Promise<PaymentsResult>;
  detect(req: FileRequest): Promise<FileKind>;
}

export const SMS_BATCH = 500;

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string | FormData | Uint8Array },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** code is the problem type of the server: password-required, wrong-password,
 * unsupported-file, picture-file, scanned-pdf, no-direction, no-section, missing-column, file-too-large or
 * unreadable-statement, among others. */
export class ProcessHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

/** A multipart/form-data body built by hand, so it works where Blob and FormData cannot carry raw bytes (Android). */
export function buildMultipart(file: Uint8Array, filename: string, fields: Record<string, string>): { body: Uint8Array; contentType: string } {
  const enc = new TextEncoder();
  const boundary = `----arthashastra${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const safe = (v: string): string => v.replace(/[\r\n"]/g, "_");
  const parts: Uint8Array[] = [];
  for (const [k, v] of Object.entries(fields)) parts.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${safe(k)}"\r\n\r\n${v}\r\n`));
  parts.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safe(filename)}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
  parts.push(file);
  parts.push(enc.encode(`\r\n--${boundary}--\r\n`));
  const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    body.set(p, at);
    at += p.length;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** Body and headers for a file upload: raw bytes use the hand built multipart, a Blob uses FormData. */
function fileBody(req: FileRequest | StatementRequest, fields: Record<string, string>): { body: FormData | Uint8Array; headers: Record<string, string> } {
  const all: Record<string, string> = { password_protected: req.passwordProtected ? "true" : "false", ...fields };
  if (req.passwordProtected && req.password) all["password"] = req.password;
  if (!(req.file instanceof Uint8Array)) {
    const form = new FormData();
    form.append("file", req.file, req.filename);
    for (const [k, v] of Object.entries(all)) form.append(k, v);
    return { body: form, headers: {} }; // no Content-Type: the runtime sets the boundary itself
  }
  const m = buildMultipart(req.file, req.filename, all);
  return { body: m.body, headers: { "Content-Type": m.contentType } };
}

export function httpProcessApi(fetchFn: FetchLike, baseUrl: string, getToken: () => Promise<string>): ProcessApi {
  async function postJson<T>(path: string, body: unknown): Promise<T> {
    const res = await fetchFn(`${baseUrl}/api/v1${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new ProcessHttpError(res.status, `${path} failed with ${res.status}`);
    return (await res.json()) as T;
  }
  async function postFile<T>(path: string, req: FileRequest, extra: Record<string, string> = {}): Promise<T> {
    const { body, headers } = fileBody(req, extra);
    const res = await fetchFn(`${baseUrl}/api/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${await getToken()}`, ...headers }, body });
    if (!res.ok) {
      const type = ((await res.json().catch(() => ({}))) as { type?: string }).type ?? "";
      const code = type.startsWith("urn:arthashastra:problem:") ? type.slice("urn:arthashastra:problem:".length) : null;
      throw new ProcessHttpError(res.status, `${path} failed with ${res.status}`, code);
    }
    return (await res.json()) as T;
  }
  return {
    async sms(messages) {
      const res = await fetchFn(`${baseUrl}/api/v1/process/sms`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messages }),
      });
      if (!res.ok) throw new ProcessHttpError(res.status, `process/sms failed with ${res.status}`);
      return ((await res.json()) as { results: SmsResult[] }).results;
    },
    async cas(req) {
      return postFile<CasResult>("/process/cas", req);
    },
    async excel(req) {
      return postFile<ExcelResult>("/process/excel", req, req.mapping ? { mapping: JSON.stringify(req.mapping) } : {});
    },
    async payments(req) {
      return postFile<PaymentsResult>("/process/payments", req);
    },
    async detect(req) {
      return (await postFile<{ kind: FileKind }>("/process/detect", req)).kind;
    },
    async classify(items, userRules) {
      const out = await postJson<{ results: { ref: string; label: LabelResult | null }[] }>("/process/classify", {
        transactions: items,
        rules_snapshot: { user_rules: userRules },
      });
      return out.results;
    },
    async train(examples) {
      return postJson<TrainResult>("/ml/train", { examples });
    },
    async statement(req) {
      const { body, headers } = fileBody(req, { ...(req.card ? { card: "true" } : {}), ...(req.section ? { section: String(req.section) } : {}) });
      const res = await fetchFn(`${baseUrl}/api/v1/process/statement`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await getToken()}`, ...headers },
        body,
      });
      if (!res.ok) {
        const type = ((await res.json().catch(() => ({}))) as { type?: string }).type ?? "";
        const code = type.startsWith("urn:arthashastra:problem:") ? type.slice("urn:arthashastra:problem:".length) : null;
        throw new ProcessHttpError(res.status, `process/statement failed with ${res.status}`, code);
      }
      return (await res.json()) as StatementResult;
    },
  };
}
