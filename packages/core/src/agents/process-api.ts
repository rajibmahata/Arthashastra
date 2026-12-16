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
}

export interface SmsResult {
  index: number;
  status: "parsed" | "ignored" | "failed" | "filtered";
  reason: string | null;
  transaction: ParsedTxn | null;
}

export interface ProcessApi {
  /** At most 500 messages per call. */
  sms(messages: SmsIn[]): Promise<SmsResult[]>;
}

export const SMS_BATCH = 500;

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ProcessHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function httpProcessApi(fetchFn: FetchLike, baseUrl: string, getToken: () => Promise<string>): ProcessApi {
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
  };
}
