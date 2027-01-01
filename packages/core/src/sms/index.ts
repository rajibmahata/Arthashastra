/**
 * sms: the phone reads bank messages itself. The text goes nowhere (docs/decisions/011).
 * phoneReadsSms swaps the network call of the capture agent for the local reader, with the same answer shape.
 */
import { bankHeader, isOtp, isScam } from "../agents/sms-filter";
import type { ProcessApi, SmsIn, SmsResult } from "../agents/process-api";
import { parseSms } from "./parse";

export { parseSms, type ParsedSms, type ReadResult } from "./parse";
export { readBill, type BillText } from "./bill";
export { extractCodes, modeFor } from "./codes";

/** What /process/sms answered, computed on the phone. Same second line of defence: only bank senders, no codes, no scams. */
export function readSms(messages: readonly SmsIn[]): SmsResult[] {
  return messages.map((m, index): SmsResult => {
    if (bankHeader(m.sender) === null) return { index, status: "filtered", reason: "not_bank", transaction: null };
    if (isOtp(m.body)) return { index, status: "filtered", reason: "otp", transaction: null };
    if (isScam(m.body)) return { index, status: "filtered", reason: "scam", transaction: null };
    const r = parseSms(m.body, m.received_at);
    if (r.status === "parsed") return { index, status: "parsed", reason: null, transaction: r.transaction };
    return { index, status: r.status, reason: r.reason, transaction: null };
  });
}

/** The same api, but messages are read on the phone: /process/sms is never called. */
export function phoneReadsSms(api: ProcessApi): ProcessApi {
  return { ...api, sms: async (messages) => readSms(messages) };
}
