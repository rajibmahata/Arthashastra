"""TRAI DLT headers of banks, card issuers and payments banks, and the institution of each.

The list is written from general knowledge; a header missing here is rejected at ingest, so it
is checked against the banks of the owner. An institution lists the words that may appear in
the name the user gave their account.
"""

from __future__ import annotations

# (headers, words that name the institution)
_INSTITUTIONS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (("HDFCBK", "HDFCBN"), ("hdfc",)),
    (
        ("SBIINB", "SBIUPI", "SBIPSG", "SBIBNK", "ATMSBI", "CBSSBI", "SBICRD"),
        ("sbi", "state bank"),
    ),
    (("ICICIB", "ICICIT"), ("icici",)),
    (("AXISBK",), ("axis",)),
    (("KOTAKB",), ("kotak",)),
    (("PNBSMS",), ("pnb", "punjab national")),
    (("BOBTXN", "BOBSMS"), ("baroda", "bob")),
    (("BOIIND",), ("bank of india", "boi")),
    (("CANBNK",), ("canara",)),
    (("UNIONB",), ("union",)),
    (("CENTBK",), ("central bank",)),
    (("INDBNK",), ("indian bank",)),
    (("IOBCHN",), ("overseas", "iob")),
    (("UCOBNK",), ("uco",)),
    (("MAHABK",), ("maharashtra",)),
    (("PSBANK",), ("punjab and sind", "punjab & sind")),
    (("IDFCFB",), ("idfc",)),
    (("INDUSB",), ("indusind",)),
    (("YESBNK",), ("yes",)),
    (("FEDBNK",), ("federal",)),
    (("RBLBNK",), ("rbl",)),
    (("IDBIBK",), ("idbi",)),
    (("BANDHN",), ("bandhan",)),
    (("DCBBNK",), ("dcb",)),
    (("KVBANK",), ("karur", "kvb")),
    (("SIBSMS",), ("south indian", "sib")),
    (("CUBANK",), ("city union", "cub")),
    (("KBLBNK",), ("karnataka",)),
    (("TMBANK",), ("tamilnad", "tmb")),
    (("CSBBNK",), ("csb",)),
    (("SCBANK",), ("standard chartered",)),
    (("HSBCIN",), ("hsbc",)),
    (("CITIBK",), ("citi",)),
    (("DBSBNK",), ("dbs",)),
    (("AUBANK",), ("au ",)),
    (("EQUTAS",), ("equitas",)),
    (("UJJIVN",), ("ujjivan",)),
    (("PAYTMB",), ("paytm",)),
    (("AIRBNK",), ("airtel",)),
    (("IPBMSG",), ("post", "ippb")),
    (("AMEXIN",), ("amex", "american express")),
    (("ONECRD",), ("onecard", "one card")),
)

INSTITUTION_WORDS: dict[str, tuple[str, ...]] = {
    header: words for headers, words in _INSTITUTIONS for header in headers
}
BANK_HEADERS = frozenset(INSTITUTION_WORDS)


def is_institution(header: str, name: str) -> bool:
    """True if ``name``, as typed by the user, names the bank that uses ``header``."""
    lowered = f"{name.lower()} "
    return any(word in lowered for word in INSTITUTION_WORDS.get(header, ()))
