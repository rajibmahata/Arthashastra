/** Bank sender headers. Mirrors services/arthashastra/parsers/sms/senders.py: a test in the
 * server suite fails if the two lists differ. */
export const BANK_HEADERS: ReadonlySet<string> = new Set([
  "AIRBNK", "AMEXIN", "ATMSBI", "AUBANK", "AXISBK", "BANDHN",
  "BOBSMS", "BOBTXN", "BOIIND", "CANBNK", "CBSSBI", "CENTBK",
  "CITIBK", "CSBBNK", "CUBANK", "DBSBNK", "DCBBNK", "EQUTAS",
  "FEDBNK", "HDFCBK", "HDFCBN", "HSBCIN", "ICICIB", "ICICIT",
  "IDBIBK", "IDFCFB", "INDBNK", "INDUSB", "IOBCHN", "IPBMSG",
  "KBLBNK", "KOTAKB", "KVBANK", "MAHABK", "ONECRD", "PAYTMB",
  "PNBSMS", "PSBANK", "RBLBNK", "SBIBNK", "SBICRD", "SBIINB",
  "SBIPSG", "SBIUPI", "SCBANK", "SIBSMS", "TMBANK", "UCOBNK",
  "UJJIVN", "UNIONB", "YESBNK",
]);

/** Words that name the institution behind each header, in lower case. Mirrors senders.py. */
export const INSTITUTION_WORDS: Readonly<Record<string, readonly string[]>> = {
  AIRBNK: ["airtel"],
  AMEXIN: ["amex", "american express"],
  ATMSBI: ["sbi", "state bank"],
  AUBANK: ["au "],
  AXISBK: ["axis"],
  BANDHN: ["bandhan"],
  BOBSMS: ["baroda", "bob"],
  BOBTXN: ["baroda", "bob"],
  BOIIND: ["bank of india", "boi"],
  CANBNK: ["canara"],
  CBSSBI: ["sbi", "state bank"],
  CENTBK: ["central bank"],
  CITIBK: ["citi"],
  CSBBNK: ["csb"],
  CUBANK: ["city union", "cub"],
  DBSBNK: ["dbs"],
  DCBBNK: ["dcb"],
  EQUTAS: ["equitas"],
  FEDBNK: ["federal"],
  HDFCBK: ["hdfc"],
  HDFCBN: ["hdfc"],
  HSBCIN: ["hsbc"],
  ICICIB: ["icici"],
  ICICIT: ["icici"],
  IDBIBK: ["idbi"],
  IDFCFB: ["idfc"],
  INDBNK: ["indian bank"],
  INDUSB: ["indusind"],
  IOBCHN: ["overseas", "iob"],
  IPBMSG: ["post", "ippb"],
  KBLBNK: ["karnataka"],
  KOTAKB: ["kotak"],
  KVBANK: ["karur", "kvb"],
  MAHABK: ["maharashtra"],
  ONECRD: ["onecard", "one card"],
  PAYTMB: ["paytm"],
  PNBSMS: ["pnb", "punjab national"],
  PSBANK: ["punjab and sind", "punjab & sind"],
  RBLBNK: ["rbl"],
  SBIBNK: ["sbi", "state bank"],
  SBICRD: ["sbi", "state bank"],
  SBIINB: ["sbi", "state bank"],
  SBIPSG: ["sbi", "state bank"],
  SBIUPI: ["sbi", "state bank"],
  SCBANK: ["standard chartered"],
  SIBSMS: ["south indian", "sib"],
  TMBANK: ["tamilnad", "tmb"],
  UCOBNK: ["uco"],
  UJJIVN: ["ujjivan"],
  UNIONB: ["union"],
  YESBNK: ["yes"],
};

/** True if name, as typed by the user, names the bank that uses header. */
export function isInstitution(header: string, name: string): boolean {
  const lowered = `${name.toLowerCase()} `;
  return (INSTITUTION_WORDS[header] ?? []).some((w) => lowered.includes(w));
}
