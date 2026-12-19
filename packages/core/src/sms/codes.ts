/**
 * Bank short codes and keywords. A port of services/arthashastra/parsers/sms/codes.py: the two lists are the
 * same, and test/sms-parse.test.ts checks the phone reader against fixtures/sms-parse-parity.json, which the
 * Python reader writes.
 *
 * Only words from this list are kept from an SMS after it is read, so a stored code can never carry personal data.
 */
export interface Code {
  /** null: the code does not say how the money moved. */
  mode: string | null;
  pattern: RegExp;
}

function code(mode: string | null, pattern: string, flags = "i"): Code {
  return { mode, pattern: new RegExp(`(?<![A-Za-z0-9])(?:${pattern})(?![A-Za-z0-9])`, flags) };
}

// Order matters for modeFor: the first code with a mode wins.
const CODES: [string, Code][] = [
  ["ATM WDL", code("atm", String.raw`ATM\s*WDL`)],
  ["ATW", code("atm", "ATW")],
  ["NWD", code("atm", "NWD")],
  ["CASH WDL", code("atm", String.raw`CASH\s*WDL`)],
  ["ATM", code("atm", "ATM")],
  ["UPI", code("upi", "UPI|VPA")],
  ["UPI/P2A", code("upi", "UPI/P2A")],
  ["UPI/P2M", code("upi", "UPI/P2M")],
  ["IMPS", code("imps", "IMPS")],
  ["NEFT", code("neft", "NEFT")],
  ["RTGS", code("rtgs", "RTGS")],
  ["NACH DR", code("nach", String.raw`NACH[\s-]*DR|NACH`)],
  ["ACH DR", code("nach", "ACH[ ]DR")],
  ["ACH-DR", code("nach", "ACH-DR")],
  ["ECS", code("ecs", "ECS")],
  ["SI", code("si", "SI", "")],
  ["POS", code("pos", "POS")],
  ["ECOM", code("ecom", "ECOM")],
  ["ONLINE", code("ecom", "ONLINE")],
  ["BIL", code("bill", "BIL")],
  ["ONL", code("bill", "ONL")],
  ["BPAY", code("bill", "BPAY")],
  ["BBPS", code("bill", "BBPS")],
  ["INFT", code("internal", "INFT")],
  ["MMT", code("internal", "MMT")],
  ["TPT", code("internal", "TPT")],
  ["CHQ", code("cheque", "CHQ|CHEQUE")],
  ["CLG", code("cheque", "CLG")],
  ["CTS", code("cheque", "CTS")],
  ["MANDATE", code("nach", "MANDATE")],
  ["AUTOPAY", code("nach", String.raw`AUTO[\s-]?PAY`)],
  ["REV", code(null, "REV(?:ERSED?)?")],
  ["RVSL", code(null, "RVSL")],
  ["REVERSAL", code(null, "REVERSAL")],
  ["CHRG", code("other", "CHRGS?|CHARGES")],
  ["FEE", code("other", "FEES?")],
  ["GST ON", code("other", "GST[ ]ON")],
  ["SMS CHGS", code("other", String.raw`SMS\s*CHGS?`)],
  ["INT.PD", code("other", String.raw`INT\.?\s?PD`)],
  ["INT CR", code("other", "INT[ ]CR")],
  ["CR INT", code("other", "CR[ ]INT")],
  // Keywords the classification rules need. They say nothing about the mode.
  ["EMI", code(null, "EMI")],
  ["LOAN", code(null, "LOAN")],
  ["PPF", code(null, "PPF")],
  ["NPS", code(null, "NPS")],
  ["NPS TRUST", code(null, String.raw`NPS\s*TRUST`)],
  ["NPS CONTRIBUTION", code(null, String.raw`NPS\s*CONTRIBUTION`)],
  ["PRAN", code(null, String.raw`PRAN(?=\W{0,3}\d)`)],
  ["RD", code(null, "RD", "")],
  ["FD", code(null, "FD", "")],
  ["TERM DEPOSIT", code(null, String.raw`TERM\s*DEPOSIT`)],
  ["PREMIUM", code(null, "PREMIUM")],
  ["TDS", code(null, "TDS")],
  ["ADVANCE TAX", code(null, String.raw`ADVANCE\s*TAX`)],
  ["CBDT", code(null, "CBDT")],
  ["SELF ASSESSMENT", code(null, String.raw`SELF\s*ASSESSMENT`)],
  ["CHALLAN", code(null, "(?<!E[- ])CHALLAN")],
  ["E-CHALLAN", code(null, "E[- ]CHALLAN")],
  ["SIP", code(null, "SIP")],
  ["SALARY", code(null, "SALARY")],
  ["CASHBACK", code(null, "CASHBACK")],
  ["REFUND", code(null, "REFUND(?:ED)?")],
  ["CC PAYMENT", code(null, String.raw`CC\s*PAYMENT`)],
  ["CARD PAYMENT", code(null, String.raw`CARD\s*PAYMENT`)],
  ["AMC", code(null, "AMC")],
];

export function extractCodes(text: string): string[] {
  return CODES.filter(([, c]) => c.pattern.test(text)).map(([name]) => name);
}

export function modeFor(codes: readonly string[]): string {
  for (const [name, c] of CODES) if (c.mode !== null && codes.includes(name)) return c.mode;
  return "other";
}
