"""Which bank and account a statement belongs to, read from its header (CR-028).

Only the bank name and the LAST 4 DIGITS leave this module (hard rule 4: no full account number is
ever stored, returned or logged). The header text is read in memory, like the rest of the file.
A header that does not say is not an error: the answer is empty and the app asks the owner.
"""

from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass

import openpyxl
import pdfplumber

from arthashastra.parsers.files import Document

_I = re.IGNORECASE
HEADER_LINES = 40

# Canonical name, then words that identify it in a header. More specific names come first.
_BANKS: tuple[tuple[str, str], ...] = (
    ("HDFC Bank", r"hdfc\s*bank|hdfcbank"),
    ("ICICI Bank", r"icici\s*bank"),
    ("Axis Bank", r"axis\s*bank"),
    ("SBI Card", r"sbi\s*card"),
    ("SBI", r"state\s*bank\s*of\s*india|\bsbi\b"),
    ("Kotak Mahindra Bank", r"kotak\s*mahindra|kotak\s*bank|\bkotak\b"),
    ("Punjab National Bank", r"punjab\s*national\s*bank|\bpnb\b"),
    ("Bank of Baroda", r"bank\s*of\s*baroda|\bbob\b"),
    ("Bank of India", r"bank\s*of\s*india"),
    ("Bank of Maharashtra", r"bank\s*of\s*maharashtra"),
    ("Canara Bank", r"canara\s*bank"),
    ("Union Bank of India", r"union\s*bank\s*of\s*india"),
    ("Indian Bank", r"indian\s*bank"),
    ("Indian Overseas Bank", r"indian\s*overseas\s*bank"),
    ("Central Bank of India", r"central\s*bank\s*of\s*india"),
    ("UCO Bank", r"\buco\s*bank"),
    ("Punjab and Sind Bank", r"punjab\s*(?:and|&)\s*sind"),
    ("IDFC First Bank", r"idfc\s*first"),
    ("IndusInd Bank", r"indusind"),
    ("Yes Bank", r"\byes\s*bank"),
    ("Federal Bank", r"federal\s*bank"),
    ("RBL Bank", r"\brbl\s*bank"),
    ("IDBI Bank", r"\bidbi\b"),
    ("Bandhan Bank", r"bandhan\s*bank"),
    ("AU Small Finance Bank", r"au\s*small\s*finance"),
    ("Equitas Small Finance Bank", r"equitas"),
    ("Ujjivan Small Finance Bank", r"ujjivan"),
    ("Jana Small Finance Bank", r"jana\s*small\s*finance"),
    ("South Indian Bank", r"south\s*indian\s*bank"),
    ("Karur Vysya Bank", r"karur\s*vysya"),
    ("Karnataka Bank", r"karnataka\s*bank"),
    ("City Union Bank", r"city\s*union\s*bank"),
    ("Tamilnad Mercantile Bank", r"tamilnad\s*mercantile"),
    ("DCB Bank", r"\bdcb\s*bank"),
    ("CSB Bank", r"\bcsb\s*bank|catholic\s*syrian"),
    ("Dhanlaxmi Bank", r"dhanlaxmi"),
    ("Jammu and Kashmir Bank", r"jammu\s*(?:and|&)\s*kashmir\s*bank"),
    ("Paytm Payments Bank", r"paytm\s*payments\s*bank"),
    ("Airtel Payments Bank", r"airtel\s*payments\s*bank"),
    ("India Post Payments Bank", r"india\s*post\s*payments"),
    ("Fino Payments Bank", r"fino\s*payments"),
    ("Jio Payments Bank", r"jio\s*payments"),
    ("OneCard", r"one\s*card|onecard"),
    ("American Express", r"american\s*express|\bamex\b"),
    ("Citibank", r"citibank|\bciti\s*bank|citi\s*bank"),
    ("HSBC", r"\bhsbc\b"),
    ("Standard Chartered", r"standard\s*chartered"),
    ("DBS Bank", r"\bdbs\s*bank|digibank"),
    ("Deutsche Bank", r"deutsche\s*bank"),
    ("Bank of America", r"bank\s*of\s*america"),
    ("JPMorgan Chase", r"jp\s*morgan|jpmorgan|\bchase\s*bank"),
    ("Wells Fargo", r"wells\s*fargo"),
    ("Barclays", r"barclays"),
    ("Lloyds Bank", r"lloyds\s*bank"),
    ("NatWest", r"natwest|national\s*westminster"),
    ("Santander", r"santander"),
    ("BNP Paribas", r"bnp\s*paribas"),
    ("Emirates NBD", r"emirates\s*nbd"),
    ("Mashreq Bank", r"mashreq"),
    ("Abu Dhabi Commercial Bank", r"abu\s*dhabi\s*commercial"),
    ("Qatar National Bank", r"qatar\s*national\s*bank"),
    ("Royal Bank of Canada", r"royal\s*bank\s*of\s*canada"),
    ("TD Bank", r"\btd\s*bank|toronto[-\s]*dominion"),
    ("Scotiabank", r"scotiabank|bank\s*of\s*nova\s*scotia"),
    ("Commonwealth Bank", r"commonwealth\s*bank"),
    ("Westpac", r"westpac"),
    ("ANZ", r"\banz\b|australia\s*and\s*new\s*zealand"),
    ("Revolut", r"revolut"),
    ("Wise", r"\bwise\s*(?:payments|account|europe)|transferwise"),
    ("Bank of Ceylon", r"bank\s*of\s*ceylon"),
    ("Sonali Bank", r"sonali\s*bank"),
)
_BANK_RES = tuple((name, re.compile(pattern, _I)) for name, pattern in _BANKS)
# A bank that is not in the list: the first line of the header that names one.
_GENERIC = re.compile(
    r"\b([A-Z][A-Za-z&.]*(?:\s+[A-Za-z&.]+){0,3}?\s+(?:Bank|Banking)(?:\s+(?:of|and)\s+[A-Z][A-Za-z]+)?"
    r"(?:\s+(?:Ltd|Limited|Plc|PLC|Inc|N\.A\.|Corporation))?)\b"
)
_NOT_A_BANK = re.compile(
    r"^(?:the\s+)?(?:bank|your\s+bank|our\s+bank|this\s+bank)$|^(?:dear|to)\b", _I
)

_ACCOUNT = re.compile(
    r"(?:a/c|acct?\.?|account)\s*(?:no|number|num|#)?\.?\s*[:\-]?\s*([0-9xX*•\- ]{6,26})",
    _I,
)
_CARD = re.compile(r"card\s*(?:no|number|num|#)\.?\s*[:\-]?\s*([0-9xX*•\- ]{8,26})", _I)
# Not a bare "credit card": an account summary lists credit cards as a product row.
_IS_CARD = re.compile(
    r"credit\s*card\s*(?:statement|bill)|card\s*statement|statement\s*of\s*card"
    r"|card\s*(?:no|number|num|#)\.?\s*[:\-]\s*[0-9xX*\u2022]",
    _I,
)


@dataclass(frozen=True)
class AccountHint:
    bank: str | None
    last4: str | None
    kind: str  # "bank" or "card"


EMPTY = AccountHint(None, None, "bank")


def _last4(candidate: str) -> str | None:
    """The last 4 digits of a number as printed, or None. Nothing else of it is kept."""
    squashed = re.sub(r"[\s\-]", "", candidate)
    tail = squashed[-4:]
    return tail if len(squashed) >= 6 and tail.isdigit() else None


def hint_from_text(text: str) -> AccountHint:
    """Bank and last 4 digits from the first lines of a statement. Pure: no file, no state."""
    head = "\n".join(text.splitlines()[:HEADER_LINES])
    bank = next((name for name, pattern in _BANK_RES if pattern.search(head)), None)
    if bank is None:
        for line in head.splitlines()[:15]:
            found = _GENERIC.search(line)
            if found and not _NOT_A_BANK.match(found[1].strip()):
                bank = " ".join(found[1].split())
                break
    kind = "card" if _IS_CARD.search(head) else "bank"
    last4 = None
    for pattern in (_CARD, _ACCOUNT) if kind == "card" else (_ACCOUNT, _CARD):
        for found in pattern.finditer(head):
            last4 = _last4(found[1])
            if last4:
                break
        if last4:
            break
    return AccountHint(bank, last4, kind)


def _header_text(document: Document) -> str:
    if document.kind == "pdf":
        with pdfplumber.open(io.BytesIO(document.data)) as pdf:
            return (pdf.pages[0].extract_text() or "") if pdf.pages else ""
    if document.kind == "csv":
        raw = document.data.decode("utf-8-sig", errors="replace")
        return "\n".join(
            " ".join(row)
            for _, row in zip(range(HEADER_LINES), csv.reader(io.StringIO(raw)), strict=False)
        )
    workbook = openpyxl.load_workbook(io.BytesIO(document.data), read_only=True, data_only=True)
    try:
        sheet = workbook.worksheets[0]
        rows = sheet.iter_rows(min_row=1, max_row=HEADER_LINES, values_only=True)
        return "\n".join(" ".join(str(c) for c in row if c is not None) for row in rows)
    finally:
        workbook.close()


def read_header(document: Document) -> AccountHint:
    """Never raises: a header that cannot be read is an empty answer, and the import goes on."""
    try:
        return hint_from_text(_header_text(document))
    except Exception:
        return EMPTY
