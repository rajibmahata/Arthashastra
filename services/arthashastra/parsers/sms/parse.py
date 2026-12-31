"""Turns one bank SMS body into transaction fields. Pure functions: nothing is stored or logged.

One generic set of patterns. A bank whose wording it cannot read gets its own module in
``templates/`` once real samples of it exist. Unknown wording gives ParseFailed, never an error.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from arthashastra.parsers.sms.codes import extract_codes, mode_for

IST = ZoneInfo("Asia/Kolkata")


@dataclass(frozen=True)
class ParsedSms:
    amount_paise: int
    direction: str
    mode: str
    account_last4: str | None
    account_kind: str  # bank or card
    counterparty_raw: str | None
    ref_no: str | None
    balance_after_paise: int | None
    occurred_at: datetime
    codes: tuple[str, ...]
    # A card: debit (belongs to a bank account), credit (its own account) or None.
    card_type: str | None = None


@dataclass(frozen=True)
class Ignored:
    """A bank message that moves no money: nothing to record."""

    reason: str  # balance_only, mandate_setup, upcoming, declined


@dataclass(frozen=True)
class ParseFailed:
    reason: str  # an error code, safe to store and log


_I = re.IGNORECASE
_AMOUNT = r"([\d,]*\d(?:\.\d{1,2})?)"
_CURRENCY = r"(?:\b(?:rs|inr)(?![a-z])[.:]?|₹)\s*"
_MONEY = re.compile(rf"(?:{_CURRENCY}|\b(?:debited|credited)\s+(?:by|with|for)\s+){_AMOUNT}", _I)
_MAX_PAISE = 10**13  # Rs 10,000 crore: anything above is not a real amount
_FOREIGN = re.compile(r"\b(?:USD|EUR|GBP|AED|SGD)\s*\d", _I)
# Words right before an amount that make it a balance or a limit.
_NOT_PAID = re.compile(r"\b(?:bal|balance|lmt|limit|due|outstanding)\b[^\d!]{0,15}$", _I)
_BAL_WORD = r"(?:\b|(?<=avl)|(?<=avbl))bal(?:ance)?\b"
_VERB_WORDS = r"(?:debited|credited|spent|withdrawn|paid)"
_BALANCE = re.compile(
    rf"{_BAL_WORD}(?:(?!{_VERB_WORDS})[^\n!]){{0,60}}?(?:{_CURRENCY}){_AMOUNT}(\s*DR\b)?"
    rf"|{_BAL_WORD}\.?\s*(?:(?:is|of)\s+)?[:-]?\s*{_AMOUNT}(\s*DR\b)?",
    _I,
)
_DEBIT = re.compile(
    r"\b(?:debited|debit\s+(?:of|by)|a\s+debit|transferred|spent|withdrawn|sent|paid|purchase|"
    r"charged|deducted|used)\b"
    # Bank of Baroda: "Rs 250 Dr. from A/C"; HDFC card UPI: a message that opens with "Txn Rs".
    r"|\bdr\b\.?(?=\s+from\b)|^\s*txn\s+(?:rs|inr)\b",
    _I,
)
_CREDIT = re.compile(
    r"\b(?:credited|credit\s+of|received|deposited|deposit\s+of|refunded|reversed)\b"
    r"|\bcr\b\.?(?=\s+(?:to|in)\s+(?:your\s+)?a/?c\b)",
    _I,
)
_DECLINED = re.compile(r"\b(?:declined|failed|unsuccessful|could\s+not\s+be|not\s+processed)\b", _I)
# Proof that money did move, even in a message about a failure.
_MOVED = re.compile(r"\b(?:debited|deducted|credited|reversed|refunded)\b", _I)
_NOT_YET = re.compile(
    r"\b(?:will|shall|to)\s+be\s+(?:auto[\s-]*)?\w+|\b(?:will|shall|is|are)\s+gett?(?:ing)?\s+\w+",
    _I,
)
_NOT_DONE = re.compile(
    r"\bif\b[^.,;]{0,40}?\b(?:debited|deducted)\b|\b(?:not|never)\s+(?:been\s+)?"
    r"(?:debited|deducted|credited)\b|\b(?:could\s+not|failed\s+to)\s+be\s+\w+"
    # "Ignore if paid" closes an autopay alert: it says nothing about money that moved (CR-083).
    r"|\bif\b[^.,;]{0,40}?\b(?:paid|made|received|settled|cleared)\b"
    r"|\bignore\b[^.;]{0,40}?\balready\s+paid\b",
    _I,
)
_PENDING = re.compile(r"\b(?:due|requested|requests?\s+money)\b", _I)
_MANDATE = re.compile(r"\b(?:mandate|autopay)\b", _I)
_SETUP = re.compile(
    r"\b(?:created|registered|set\s*up|revoked|cancelled|modified|paused|approved|activated)\b", _I
)
# Words of an offer: whatever amount follows has not moved.
_OFFER = re.compile(
    r"\b(?:can|could|may|might|would)\s+be\s+(?:credited|debited|yours)\b|\bpre[\s-]*approved\b|"
    r"\bapply\s+now\b|\beligible\b|\bget\s+(?:up\s*to\b|flat\b|rs\b|inr\b|₹)|"
    r"\blimit\s+raised\b|\bT&C",
    _I,
)
# Fraud advice at the end of a message: not part of the transaction.
_ADVICE = re.compile(
    r"\b(?:not\s+(?:you|u\b|done\s+by)|if\s+not|to\s+block|to\s+dispute|call\s+\d)", _I
)
# Which side of a transfer the reader is on.
_TO_PAYEE = re.compile(r"\bcredited\s+to\s+(?:the\s+)?(?:beneficiary|payee)\b", _I)
_FROM_MINE = re.compile(r"\bfrom\s+your\s+(?:\w+\s+){0,2}?(?:a/c|acct?|account)\b\.?\s*[x*\d]", _I)
_TO_MINE = re.compile(
    r"\b(?:to|in|into)\s+your\s+(?:\w+\s+){0,2}?(?:a/c|acct?|account)\b|\bpaid\s+to\s+you\b", _I
)
# Card or account, an optional masked prefix, then the last digits.
_ACCOUNT = re.compile(
    r"\b(a/c|acct|account|ac|card)(?![a-wyz])\.?\s*(?:(?:no|number)\b\.?\s*)?"
    r"(?:ending\s*(?:with\s+|in\s+)?)?[:-]?\s*(?:\d{1,6}[ -]?(?=[x*]))?"
    # ICICI writes three digits after the mask (XX234); Bank of Baroda masks with dots (...1234).
    r"(?:(?:[x*]|\.{2,})(?:[x*.]|[ -](?=[x*\d]))*(\d{3,})|(\d{4,}))(?!\d)",
    _I,
)
# HDFC autopay: "debited from HDFC Bank XX1234", with no word for the account.
_BANK_ACCOUNT = re.compile(r"\b(bank)\s+[x*]+(\d{3,})(?!\d)", _I)
_YOUR_BEFORE = re.compile(r"\byour\s+$", _I)
_FROM_BEFORE = re.compile(r"\bfrom\s+(?:\w+\s+){0,3}$", _I)
_TO_BEFORE = re.compile(r"\b(?:to|in|into)\s+(?:(?:the|your|beneficiary|payee|bank)\s+){0,2}$", _I)
_REF = (
    re.compile(r"\bUPI(?:\s*[:/]\s*|\s+)(?:P2[AM]/)?(\d{9,})", _I),
    # HDFC: "For IMPS -NAME- 634810634341"; ICICI: "IMPS:634812345687"; Axis: "NEFT/AXOIC12345678/"
    re.compile(r"\bIMPS\s*-[^-\n]{1,50}-\s*(\d{9,})", _I),
    re.compile(r"\b(?:IMPS|NEFT|RTGS)\s*[:/]\s*((?=[A-Z]*\d)[A-Z0-9]{8,})(?![A-Z0-9])", _I),
    # HDFC: "NEFT Cr-IFSC-PAYER-PAYEE-UTR"
    re.compile(r"\bNEFT\s*Cr-[A-Z]{4}0[A-Z0-9]{6}-(?:[^-\n]*-)*?([A-Z]{4}[A-Z0-9]*\d{8,})", _I),
    re.compile(
        r"\b(?:ref(?:erence|no)?|rrn|utr|txn\s*(?:id|no))\b\.?\s*(?:(?:no|number|id)\b\.?\s*)?"
        r"(?:is\s+)?[:#-]?\s*([A-Z]{0,8}\d{6,}[A-Z0-9]*)",
        _I,
    ),
)
_VPA = re.compile(r"(?<![\w.-])([\w.-]{2,}@[a-z]{2,})\b(?!\.\w)", _I)
_NO_NAME = r"(?:a/c|ac|acct|account|your|you|the|card|vpa|block|rs|inr|neft|imps|rtgs|upi)\b"
_NAME = (
    rf"(?!{_NO_NAME}|(?:rs|inr)\.?\s*\d)(?:transfer\s+(?:from|to)\s+)?"
    # A store number in front is not part of the name: "13250 Apollo Pharmacy" (CR-084).
    rf"(?:\d{{4,9}}[ -]+(?!{_NO_NAME}|(?:hrs|hours|on|via|at|is|for|ref)\b))?"
    # A short number is: "24 SEVEN", "1MG". Not a date, a time or a count.
    r"((?:\d{1,3} ?(?!(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?"
    r"|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])"
    r"|(?:am|pm|hrs?|hours?|mins?|minutes?|days?|months?|years?|st|nd|rd|th|lakhs?|lacs?|crores?)\b))?"
    r"[A-Za-z][\w &'*./-]{1,40}?)"
)
# The payee alone on its line, whatever it is written with: "To THE BAKERY", "To CAFE @ PARK".
_TO_LINE = re.compile(r"\n[ \t]*To[ \t]*:?[ \t]+([^\n]{2,41}?)[ \t]*\n", _I)
_TO_LINE_ACCOUNT = re.compile(r"\b(?:a/?c|acct|account|card)\b[^\n]*\d{3}|[x*]{2,}\d", _I)
_HAS_LETTER = re.compile("[A-Za-z\u0080-\uffff]")
_STORE_NO = re.compile(r"^\d{4,9}[ -]+(?=[A-Za-z])")
_NAME_END = (
    r"(?=\s+(?:on|via|ref|refno|upi|avl|avbl|bal|dt|at|for|to|towards|from|credited|debited|"
    r"is|has)\b|\s*[.;,(\n]|\s+\d{1,2}[-/]|\s*$)"
)
_PATH_NAME = re.compile(r"\bUPI/(?:P2[AM]/)?\d{6,}/([^/\n.]{2,40})", _I)
_ICICI_NAME = re.compile(rf";\s*{_NAME}\s+credited\b", _I)
_DEBIT_NAME = re.compile(rf"\b(?:trf\s+to|txn\s+with|towards|at|to|info:)\s+{_NAME}{_NAME_END}", _I)
# ICICI card: "on 14-Dec-26 on AMAZON"
_ON_NAME = re.compile(rf"(?<=\d)\s+on\s+{_NAME}{_NAME_END}", _I)
# Axis card: the shop stands alone on the line after the date and time.
_LINE_NAME = re.compile(
    r"\d\d:\d\d(?::\d\d)?(?:\s*IST)?\s*\n(?!\s*(?:avl|avbl|not\s+you|bal)\b)"
    r"([A-Za-z][^\n]{1,40}?)\s*\n",
    _I,
)
_CREDIT_NAME = re.compile(rf"\b(?:from|by|info:)\s+{_NAME}{_NAME_END}", _I)
# Wordings that carry the other side in a code, a mobile mask or only as an account tail (CR-026).
_END_OF_NAME = r"(?=\s+(?:Kotak|HDFC|SBI|ICICI|Axis|Bank)\b|\s*[.;,(\n]|\s*$)"
_NACH_NAME = re.compile(
    rf"\btowards\s+NACH-(?:[A-Za-z]{{2,5}}|\d+)-\s*([A-Za-z][^\n(;,]{{2,50}}?){_END_OF_NAME}", _I
)
_MOBILE_NAME = re.compile(
    r"\blinked\s+to\s+mobile(?:\s+(?:no|number)\.?)?\s*[\dXx*]+-"
    r"([A-Za-z][A-Za-z .]{1,40}?)(?=\s*[(.;,\n]|\s*$)",
    _I,
)
# NEFT: HDFC "NEFT Cr-IFSC-PAYER-", Axis "NEFT/UTR/PAYER", ICICI and others "NEFT-PAYER".
_NEFT_NAME = (
    re.compile(r"\bNEFT\s*Cr-[A-Z]{4}0[A-Z0-9]{6}-([A-Za-z][^-\n]{1,50}?)\s*-", _I),
    re.compile(r"\b(?:NEFT|RTGS)/[A-Z0-9]{8,}/([A-Za-z][^/\n.]{1,40})", _I),
    re.compile(
        r"\b(?:NEFT|RTGS)-(?!Cr\b)([A-Za-z][A-Za-z0-9 &]{1,40}?)"
        r"(?=\s*[.,;(\n-]|\s+(?:avl|avbl|on|ref|bal)\b|\s*$)",
        _I,
    ),
)
_IMPS_NAME = re.compile(r"\bIMPS\s*-\s*([A-Za-z][A-Za-z .]{1,40}?)\s*-", _I)
_TO_ACCOUNT = re.compile(
    r"(?:\b(?:to|and)|&)\s+(?:a/?c|acct)\s*(?:no\.?\s*)?[x*]*(\d{3,4})(?!\d)", _I
)
_NACH = re.compile(r"\bNACH\b", _I)
# The bank gives no name at all: say how the money moved instead of leaving the payee unknown.
_UNNAMED = (
    (re.compile(r"\bNEFT\b", _I), "NEFT transfer"),
    (re.compile(r"\bIMPS\b", _I), "IMPS transfer"),
    (re.compile(r"\bRTGS\b", _I), "RTGS transfer"),
    (re.compile(r"\b(?:debit|credit)\s+by\s+transfer\b", _I), "Bank transfer"),
)
_NOT_A_NAME = re.compile(
    r"^(?:neft|imps|rtgs|upi|atm|pos|transfer|dr|mr|mrs|ms|shri|smt)$|\batm\b|\brs\b|\d{6,}", _I
)

_MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
_ISO_DATE = re.compile(r"(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)")
_DATE = (
    re.compile(r"(?<!\d)(\d{1,2})([-/.])(\d{1,2})\2(20\d\d|\d\d)(?!\d)"),
    re.compile(rf"(?<!\d)(\d{{1,2}})([-/. ]?)({'|'.join(_MONTHS)})[a-z]*\2(20\d\d|\d\d)(?!\d)", _I),
)
_TIME = re.compile(r"(?<![\d:])([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?![\d:])")


def paise(amount: str) -> int:
    """'1,234.5' to 123450, without floats."""
    rupees, _, fraction = amount.replace(",", "").partition(".")
    return int(rupees) * 100 + int(fraction.ljust(2, "0"))


def _dates(body: str) -> list[date]:
    found: list[tuple[int, str, str, str]] = [
        (m.start(), m[1], m[2], m[3]) for m in _ISO_DATE.finditer(body)
    ]
    for pattern in _DATE:
        found += [(m.start(), m[4], m[3], m[1]) for m in pattern.finditer(body)]
    dates = []
    for _, year, month, day in sorted(found):
        number = int(month) if month.isdigit() else _MONTHS.index(month.lower()) + 1
        try:
            dates.append(date(int(year) + (2000 if len(year) == 2 else 0), number, int(day)))
        except ValueError:
            continue
    return dates


def _occurred_at(body: str, received_at: datetime) -> datetime:
    """The date and time in the message (IST), falling back to when it arrived."""
    received = received_at.astimezone(IST)
    # A date far from the arrival is a due date or a validity, not the transaction.
    day = next((d for d in _dates(body) if -1 <= (received.date() - d).days <= 30), received.date())
    clock = _TIME.search(body)
    if clock:
        at = time(int(clock[1]), int(clock[2]), int(clock[3] or 0))
    else:
        # No time in the message: the time of arrival tells two payments of one day apart.
        at = received.timetz().replace(tzinfo=None)
    value = datetime.combine(day, at, IST)
    return value if value <= received + timedelta(days=1) else received


def _balance(text: str) -> tuple[int | None, set[int]]:
    """(balance in paise, negative when overdrawn; where balance amounts start)."""
    value, starts = None, set()
    for match in _BALANCE.finditer(text):
        group = 1 if match[1] else 3
        starts.add(match.start(group))
        amount = paise(match[group])
        if value is None and amount <= _MAX_PAISE:
            value = -amount if match[group + 1] else amount
    return value, starts


def _amount(text: str) -> int | None:
    """The first amount that is not a balance or a limit."""
    balances = _balance(text)[1]
    for match in _MONEY.finditer(text):
        before = text[max(0, match.start() - 30) : match.start()]
        if match.start(1) not in balances and not _NOT_PAID.search(before):
            return paise(match[1])
    return None


def _direction(done: str) -> str | None:
    debit, credit = _DEBIT.search(done), _CREDIT.search(done)
    if debit is None and credit is None:
        return None
    if _TO_PAYEE.search(done) or _FROM_MINE.search(done):
        return "debit"
    if _TO_MINE.search(done) and not re.search(r"\bdebited\b", done, _I):
        return "credit"
    first = min((m for m in (debit, credit) if m), key=lambda m: m.start())
    return "debit" if first.re is _DEBIT else "credit"


def _account(text: str, direction: str) -> re.Match[str] | None:
    """The account of the reader, not that of the other side of a transfer."""
    near, far = (_FROM_BEFORE, _TO_BEFORE) if direction == "debit" else (_TO_BEFORE, _FROM_BEFORE)
    mentions = [(m, text[max(0, m.start() - 30) : m.start()]) for m in _ACCOUNT.finditer(text)]
    for match, before in mentions:
        if near.search(before):
            return match

    def other_side(before: str) -> bool:
        # "DEBITED to your account XXX1234" (Canara): "to your" never names the payee.
        return bool(far.search(before)) and not (
            direction == "debit" and _YOUR_BEFORE.search(before)
        )

    if not mentions:
        return _BANK_ACCOUNT.search(text)
    return next((match for match, before in mentions if not other_side(before)), None)


_CARD_BEFORE = re.compile(r"\bcard\s+(?:no\.?\s*)?$", _I)


def _account_kind(text: str, account: re.Match[str] | None) -> str:
    """A card, also when the bank writes "Credit Card Account 4xxx5678"."""
    if account is None:
        return "bank"
    if account[1].lower() == "card":
        return "card"
    return (
        "card"
        if _CARD_BEFORE.search(text[max(0, account.start() - 20) : account.start()])
        else "bank"
    )


_DEBIT_CARD = re.compile(r"\bdebit\s+card\b", _I)
_CREDIT_CARD = re.compile(r"\bcredit\s+card\b", _I)


def _card_type(text: str, kind: str) -> str | None:
    if kind != "card":
        return None
    if _DEBIT_CARD.search(text):
        return "debit"
    return "credit" if _CREDIT_CARD.search(text) else None


def _counterparty(text: str, direction: str) -> str | None:
    path = _PATH_NAME.search(text)
    if path:
        return _STORE_NO.sub("", path[1].strip())
    vpa = _VPA.search(text)
    if vpa:
        return vpa[1]
    for pattern in (_NACH_NAME, _MOBILE_NAME, _IMPS_NAME):
        found = pattern.search(text)
        if found:
            name = " ".join(found[1].split()).strip(" .-/")
            if len(name) > 1 and not _NOT_A_NAME.search(name):
                return name
    for pattern in _NEFT_NAME:
        found = pattern.search(text)
        if found:
            name = " ".join(found[1].split()).strip(" .-/")
            if len(name) > 1 and not _NOT_A_NAME.search(name):
                return name
    patterns = (
        (_ICICI_NAME, _DEBIT_NAME, _ON_NAME, _LINE_NAME)
        if direction == "debit"
        else (_CREDIT_NAME,)
    )
    for pattern in patterns:
        for match in pattern.finditer(text):
            name = " ".join(match[1].split()).strip(" .-/")
            if len(name) > 1 and not _NOT_A_NAME.search(name):
                return name
    if direction == "debit":
        line = _TO_LINE.search(text)
        if line and _HAS_LETTER.search(line[1]) and not _TO_LINE_ACCOUNT.search(line[1]):
            name = _STORE_NO.sub("", " ".join(line[1].split())).strip(" .-/")
            if len(name) > 1 and not _NOT_A_NAME.search(name):
                return name
        tail = _TO_ACCOUNT.search(text)
        if tail:
            return f"Account ending {tail[1]}"
        if _NACH.search(text):
            return "NACH debit"
    for pattern, label in _UNNAMED:
        if pattern.search(text):
            return label
    return None


def _without_verb(text: str) -> Ignored | ParseFailed:
    """A message that states no movement of money. Ignored only when that is certain: an
    ignored body is deleted."""
    if _MANDATE.search(text) and _SETUP.search(text):
        return Ignored("mandate_setup")
    if _NOT_YET.search(text) or _PENDING.search(text):
        return Ignored("upcoming")
    if _BALANCE.search(text) and _amount(text) is None:
        return Ignored("balance_only")
    return ParseFailed("no_direction")


def parse_sms(body: str, received_at: datetime) -> ParsedSms | Ignored | ParseFailed:
    advice = _ADVICE.search(body)
    text = body[: advice.start()] if advice and advice.start() > 20 else body
    done = _NOT_DONE.sub(" ", _NOT_YET.sub(" ", text))
    if _DECLINED.search(text) and not _MOVED.search(done):
        return Ignored("declined")
    direction = _direction(done)
    if direction is None:
        return _without_verb(text)

    if _OFFER.search(text):
        return ParseFailed("offer")
    if _FOREIGN.search(text):
        return ParseFailed("foreign_currency")
    amount = _amount(text)
    if not amount:
        return ParseFailed("no_amount")
    if amount > _MAX_PAISE:
        return ParseFailed("bad_amount")

    account = _account(text, direction)
    ref = next((m[1] for m in (p.search(text) for p in _REF) if m), None)
    if account is None and ref is None:
        return ParseFailed("no_account")  # a notice, not a transaction
    codes = extract_codes(text)
    mode = mode_for(codes)
    kind = _account_kind(text, account)
    return ParsedSms(
        amount_paise=amount,
        direction=direction,
        mode=mode,
        account_last4=(account[2] or account[3])[-4:] if account else None,
        account_kind=kind,
        counterparty_raw=None if mode == "atm" else _counterparty(text, direction),
        ref_no=ref,
        # On a card the figure is a limit or an outstanding, never the balance of an account.
        balance_after_paise=None if kind == "card" else _balance(text)[0],
        occurred_at=_occurred_at(text, received_at),
        codes=tuple(codes),
        card_type=_card_type(text, kind),
    )
