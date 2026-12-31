/**
 * How to ask each bank for a balance (CR-086, docs/decisions/025).
 *
 * RULE: a number goes in only after it was read on the own website of that bank, and `page` is where. Never take one
 * from a search result, a blog or a message: fake bank numbers are a common scam. A bank whose site shows no number,
 * or could not be read, has no `ways` and the app gives the link. The app never learns or changes a number by itself.
 */
export type BalanceWayKind = "missed_call" | "voice" | "sms";

export interface BalanceWay {
  /** missed_call: the call cuts and the bank replies by message. voice: the balance is spoken. sms: you send a text. */
  kind: BalanceWayKind;
  /** As shown to the person. */
  number: string;
  /** sms only: how the text starts. The person adds the rest in their own messages app. */
  text?: string;
}

export interface BankContact {
  name: string;
  match: RegExp;
  /** Outside India the balance is not in rupees and the reply is not read. */
  abroad?: true;
  ways: readonly BalanceWay[];
  /** What to know first, in one or two short sentences. */
  note?: string;
  /** A page on the own website of the bank. */
  page: string;
}

/** The day the pages below were read. */
export const BANKS_CHECKED = "2026-12-31";

const missed = (number: string): BalanceWay => ({ kind: "missed_call", number });
const voice = (number: string): BalanceWay => ({ kind: "voice", number });

// Order matters: a longer name comes before a shorter one that is inside it ("South Indian Bank" before "Indian Bank").
export const BANKS: readonly BankContact[] = [
  { name: "SBI", match: /\bsbi\b|state bank/, ways: [missed("92237 66666"), voice("1800 1234")], note: "The missed call works after you register your number with SBI Quick once. The SBI page shows how.", page: "https://sbi.bank.in/web/personal-banking/information-services/kyc-guidelines/sbi-quick-missed-call-banking" },
  { name: "HDFC Bank", match: /\bhdfc\b/, ways: [missed("1800 270 3333")], note: "Register once first: the HDFC Bank page shows the text to send.", page: "https://v.hdfc.bank.in/htdocs/common/account-balance/index.html" },
  { name: "ICICI Bank", match: /\bicici\b/, ways: [missed("95946 12612")], page: "https://www.icici.bank.in/personal-banking/ways-to-bank/mobile-banking/sms-banking" },
  { name: "Axis Bank", match: /\baxis\b/, ways: [missed("1800 419 5959")], page: "https://application.axis.bank.in/webforms/axis-support/sub-issues/Bank-CA-chargeandbaln-1.aspx" },
  { name: "Kotak Mahindra Bank", match: /\bkotak\b/, ways: [missed("1800 274 0110")], page: "https://www.kotak.bank.in/en/help-center/bank-account/account-balance-related/how-can-check-my-account-balance-.html" },
  { name: "Punjab and Sind Bank", match: /punjab (?:and|&) sind|\bpsb\b/, ways: [missed("70390 35156")], page: "https://www.punjabandsind.bank.in/content/customer-care" },
  { name: "Punjab National Bank", match: /\bpnb\b|punjab national/, ways: [missed("1800 180 2223")], note: "For savings and current accounts.", page: "https://pnb.bank.in/Missed-Call.html" },
  { name: "Bank of Baroda", match: /\bbaroda\b|\bbob\b/, ways: [missed("84680 01155")], note: "Up to 3 times a day.", page: "https://bankofbaroda.bank.in/digital-products/other-digital-services/phone-banking/missed-call-service" },
  { name: "IDFC First Bank", match: /\bidfc\b/, ways: [missed("1800 2700 720")], page: "https://www.idfcfirst.bank.in/finfirst-blogs/savings-account/different-ways-to-check-bank-balance" },
  { name: "IndusInd Bank", match: /\bindusind\b/, ways: [missed("1800 274 1000")], page: "https://www.indusind.bank.in/iblogs/savings-account/how-to-check-bank-balance/" },
  { name: "South Indian Bank", match: /south indian|\bsib\b/, ways: [missed("92230 08488")], note: "The reply covers every account on your number.", page: "https://www.southindianbank.bank.in/personal/other-services/sib-missed-call-service" },
  { name: "Indian Overseas Bank", match: /indian overseas|\biob\b/, ways: [], page: "https://www.iob.bank.in/en/reach-us" },
  { name: "Indian Bank", match: /\bindian bank\b/, ways: [missed("96776 33000")], page: "https://indianbank.bank.in/en/sms-banking/-missed-call-service" },
  { name: "Central Bank of India", match: /central bank/, ways: [missed("95552 44442")], page: "https://centralbank.bank.in/en/missed-call-facility" },
  { name: "Union Bank of India", match: /union bank of india|^union bank$/, ways: [voice("1800 2333")], note: "You need the phone banking PIN of your account.", page: "https://www.unionbankofindia.bank.in/en/common/customer-care" },
  { name: "Bank of India", match: /\bbank of india\b|\bboi\b/, ways: [], page: "https://bankofindia.bank.in/customer-care" },
  { name: "Bank of Maharashtra", match: /maharashtra/, ways: [missed("98333 35555")], page: "https://bankofmaharashtra.bank.in/contact-us" },
  { name: "Canara Bank", match: /\bcanara\b/, ways: [], page: "https://www.canarabank.bank.in/pages/missed-call-banking" },
  { name: "IDBI Bank", match: /\bidbi\b/, ways: [], page: "https://www.idbi.bank.in/customer-care-centre.aspx" },
  { name: "UCO Bank", match: /\buco\b/, ways: [], note: "UCO Bank gives the balance on WhatsApp.", page: "https://www.uco.bank.in/whatsapp-banking1" },
  { name: "Yes Bank", match: /\byes bank\b/, ways: [], page: "https://www.yes.bank.in/contact-us/write-to-us" },
  { name: "Federal Bank", match: /\bfederal bank\b/, ways: [missed("84319 00900")], note: "Register once first: the Federal Bank page shows the text to send.", page: "https://www.federal.bank.in/missed-call-balance-enquiry" },
  { name: "RBL Bank", match: /\brbl\b/, ways: [missed("1800 419 0610")], note: "For savings and current accounts.", page: "https://www.rbl.bank.in/personal-banking/convenience-banking/missed-call-facility" },
  { name: "Bandhan Bank", match: /\bbandhan\b/, ways: [{ kind: "sms", number: "62922 07155", text: "BAL " }], note: "Add your account number after BAL in your messages app. This app never sees or keeps it. Register once first, as the Bandhan Bank page shows.", page: "https://bandhan.bank.in/personal/mobile-banking/bandhan-bank-sms-banking" },
  { name: "AU Small Finance Bank", match: /\bau (?:small|bank)|^au$/, ways: [missed("1800 120 2586")], page: "https://www.au.bank.in/blogs/au-bank-missed-call-service" },
  { name: "India Post Payments Bank", match: /india post|\bippb\b/, ways: [missed("99102 23398")], note: "Register once first with a missed call to the number on the bank page.", page: "https://ippbonline.bank.in/web/ippb/missed-call-banking" },
  { name: "Karur Vysya Bank", match: /karur|\bkvb\b/, ways: [missed("92662 92666")], page: "https://www.kvb.bank.in/ways-to-bank/missed-call-banking/" },
  { name: "Karnataka Bank", match: /karnataka bank/, ways: [], page: "https://www.karnatakabank.bank.in/digital-banking/missed-call-banking-service" },
  { name: "City Union Bank", match: /city union|\bcub\b/, ways: [], page: "https://cityunionbank.bank.in/tech-banking-other-tech-services" },
  { name: "Tamilnad Mercantile Bank", match: /tamilnad|\btmb\b/, ways: [], page: "https://www.tmb.bank.in/customer-care-support" },
  { name: "DCB Bank", match: /\bdcb\b/, ways: [missed("75066 60011")], page: "https://www.dcb.bank.in/ways-to-bank/dcb-missed-call-facility" },
  { name: "CSB Bank", match: /\bcsb\b/, ways: [missed("88288 00900")], page: "https://www.csb.bank.in/balance-enquiry" },
  { name: "Ujjivan Small Finance Bank", match: /ujjivan/, ways: [missed("92430 12121")], page: "https://www.ujjivansfb.bank.in/sms-missed-call-banking" },
  { name: "Equitas Small Finance Bank", match: /equitas/, ways: [], page: "https://equitas.bank.in/" },
  { name: "HSBC", match: /\bhsbc\b/, ways: [], note: "HSBC phone banking reads out the balance. The number for your country is on the HSBC page.", page: "https://www.hsbc.bank.in/ways-to-bank/phone-banking/" },
  { name: "Standard Chartered", match: /standard chartered/, ways: [], page: "https://www.sc.bank.in/bank-with-us/phone-banking/" },
  { name: "DBS Singapore", match: /\bposb\b|\bdbs\b.*singapore/, abroad: true, ways: [voice("+65 6327 2265")], note: "Choose deposit accounts, then 1 to hear the balance.", page: "https://www.dbs.com.sg/personal/support/bank-deposit-accounts-check-account-balance.html" },
  { name: "DBS Bank", match: /\bdbs\b/, ways: [], page: "https://www.dbs.bank.in/digibank/in/banking/app-features/digibot" },
  { name: "Emirates NBD", match: /emirates nbd/, abroad: true, ways: [voice("+971 600 540000")], page: "https://www.emiratesnbd.com/en/help-and-support/all-you-can-do-with-phone-banking" },
  { name: "Citibank", match: /\bciti(?:bank)?\b/, abroad: true, ways: [], page: "https://www.citi.com/" },
  { name: "Chase", match: /\bchase\b/, abroad: true, ways: [], note: "Chase text banking answers the word BAL once you turn it on in your Chase account.", page: "https://www.chase.com/" },
  { name: "Bank of America", match: /bank of america/, abroad: true, ways: [], page: "https://info.bankofamerica.com/en/digital-banking" },
  { name: "Wells Fargo", match: /wells fargo/, abroad: true, ways: [], page: "https://www.wellsfargo.com/mobile-online-banking/" },
  { name: "Barclays", match: /\bbarclays\b/, abroad: true, ways: [], page: "https://www.barclays.co.uk/ways-to-bank/telephone-banking/" },
];

/** The bank behind the name of an account, as the app or the person wrote it. Null when it is not on the list. */
export function bankContact(institution: string): BankContact | null {
  const name = institution.toLowerCase().replace(/\s+/g, " ").trim();
  return BANKS.find((b) => b.match.test(name)) ?? null;
}

/** What to open: the dialler, or the messages app with the text begun. Neither calls nor sends by itself. */
export function wayLink(way: BalanceWay): string {
  const number = way.number.replace(/[^\d+]/g, "");
  return way.kind === "sms" ? `sms:${number}?body=${encodeURIComponent(way.text ?? "")}` : `tel:${number}`;
}
