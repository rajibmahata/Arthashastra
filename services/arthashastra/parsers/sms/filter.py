"""Server side SMS filter (plan M3 D1).

The phone filters first; this is the second line, so that a faulty or old companion cannot put
personal SMS on the server. Pure functions: nothing here stores or logs a message.

The header list and the OTP patterns are written from general knowledge. A bank header missing
here is rejected, so M4 checks the list against the banks of the owner.
"""

from __future__ import annotations

import re

# TRAI DLT headers of banks, card issuers and payments banks.
BANK_HEADERS = frozenset(
    {
        # HDFC, SBI, ICICI, Axis, Kotak
        "HDFCBK",
        "HDFCBN",
        "SBIINB",
        "SBIUPI",
        "SBIPSG",
        "SBIBNK",
        "ATMSBI",
        "CBSSBI",
        "SBICRD",
        "ICICIB",
        "ICICIT",
        "AXISBK",
        "KOTAKB",
        # public sector
        "PNBSMS",
        "BOBTXN",
        "BOBSMS",
        "BOIIND",
        "CANBNK",
        "UNIONB",
        "CENTBK",
        "INDBNK",
        "IOBCHN",
        "UCOBNK",
        "MAHABK",
        "PSBANK",
        # private and foreign
        "IDFCFB",
        "INDUSB",
        "YESBNK",
        "FEDBNK",
        "RBLBNK",
        "IDBIBK",
        "BANDHN",
        "DCBBNK",
        "KVBANK",
        "SIBSMS",
        "CUBANK",
        "KBLBNK",
        "TMBANK",
        "CSBBNK",
        "SCBANK",
        "HSBCIN",
        "CITIBK",
        "DBSBNK",
        # small finance, payments banks, card issuers
        "AUBANK",
        "EQUTAS",
        "UJJIVN",
        "PAYTMB",
        "AIRBNK",
        "IPBMSG",
        "AMEXIN",
        "ONECRD",
    }
)
# Two letter operator prefix and the message type suffix are both optional. -S service, -T
# transactional and -G government pass; -P is promotional and is refused.
_SENDER = re.compile(r"(?:[A-Z]{2}-)?([A-Z0-9]{6})(?:-[STG])?")


def bank_header(sender: str) -> str | None:
    """The sender in upper case if it is a bank header on the list, else None."""
    upper = sender.upper()
    match = _SENDER.fullmatch(upper)
    return upper if match and match.group(1) in BANK_HEADERS else None


def header_code(sender: str) -> str:
    """The 6 character header of an accepted sender: the same for every operator prefix."""
    match = _SENDER.fullmatch(sender.upper())
    if match is None:
        raise ValueError("not a header sender")
    return match.group(1)


_FLAGS = re.IGNORECASE | re.DOTALL
# Words that name a one time code.
_STRONG = (
    r"(?:otp|one[\s-]*time[\s-]*(?:password|passcode|pin|code)|pass\s*code|password"
    r"|(?:verification|secure|security)\s+code)"
)
# "code" and "PIN" count too, but not a postal, offer or branch code.
_WEAK = (
    r"(?:(?<!pin )(?<!promo )(?<!coupon )(?<!ifsc )(?<!swift )(?<!branch )code"
    r"|[mt]?pin(?!\s*code))"
)
_WORD = rf"\b(?:{_STRONG}|{_WEAK})\b"
_CODE_WORD = re.compile(_WORD, _FLAGS)

# 4 to 8 digits standing alone: not part of a decimal, date, masked or longer number.
_RUN = re.compile(r"(?<![\w.,/*+])(?<!\d-)(?<![x]-)\d{4,8}(?![\w/*]|[.,-]\d)", re.IGNORECASE)
# Text right before a run that makes it something else than a code.
_NOT_A_CODE = re.compile(
    # amounts, balances, limits
    r"(?:(?:\b(?:rs|inr|amt|amount)\.?|\u20b9)\s*"
    r"|\b(?:bal|balance|lmt|limit)\b\.?\s*(?:(?:is|of)\s+)?[:=-]?\s*"
    # reference numbers
    r"|\b(?:ref|refno|reference|utr|rrn|id)\b\.?\s*(?:(?:no|number|id)\b\.?\s*)?"
    r"(?:is\s+)?[:#=-]?\s*"
    # card and account endings, SMS block commands
    r"|\b(?:card|a/c|ac|acct|account|ending|block)\b\.? *"
    r"(?:(?:no|number)\b\.? *|(?:with|in) +)?"
    # phone numbers
    r"|\b(?:call|dial|helpline|contact|phone|toll[\s-]*free)\b(?:\s+us)?(?:\s+(?:on|at))?"
    r"\s*[:=-]?\s*"
    r"|\bto\s+)\Z",
    _FLAGS,
)
# A whole toll free number, however it is spaced: 1800 1080, 1800 258 6161.
_TOLL_FREE = re.compile(r"(?<!\d)1[89]00(?:[ -]\d{3,4}){1,2}(?!\d)")
# A 24 hour time is only recognised with "hrs" after it or "at" or "@" before it.
_TIME = re.compile(r"(?:[01]\d|2[0-3])[0-5]\d")
_TIME_AFTER = re.compile(r"\s*hrs?\b", re.IGNORECASE)
_TIME_BEFORE = re.compile(r"(?:@|\bat)\s*\Z", re.IGNORECASE)
_YEAR = re.compile(r"(?:19|20)\d\d")

# A code bound to a code word. Before the digits: "OTP ... is 482913", "code: 482913" (not
# across a sentence end), or the name right in front of it, "OTP 482913".
_BOUND_BEFORE = re.compile(
    rf"(?:{_WORD}(?:(?!(?<!\brs)(?<!\bno)[.!?]\s).){{0,120}}?(?:\bis\b|[:=])\s*"
    rf"|\b{_STRONG}\b(?:\s*[-(]\s*|\s+))\Z",
    _FLAGS,
)
# After the digits: "482913 is your OTP".
_BOUND_AFTER = re.compile(
    rf"\s+(?:is|as)\s+(?:(?:your|the|an?)\s+)?(?:[\w'&]+[\s/-]+){{0,5}}?\(?{_WORD}", _FLAGS
)
# "Use 482913 to login".
_USE_BEFORE = re.compile(r"\b(?:use|enter)\s+(?:(?:otp|code)\s+)?\Z", _FLAGS)
_USE_AFTER = re.compile(r"\s+(?:to|as|for)\b", _FLAGS)

# A completed transaction. "will be debited" and "to be debited" are not completed.
_NOT_YET = re.compile(r"\b(?:to|will|shall)\s+be\s+(?:auto[\s-]*)?\w+", _FLAGS)
# "successful" counts only for a transaction or payment: OTP prompts also talk about success.
_DONE = re.compile(
    r"\b(?:debited|credited|spent|withdrawn|sent|received|paid|refunded|charged|transferred"
    r"|deducted|(?:was|been)\s+used)\b"
    r"|\b(?:txn|transaction|payment)\b[^!]{0,100}?\bsuccessful\b",
    _FLAGS,
)

# A clause that only tells the reader to keep codes private. It stops at punctuation and
# before a number, so it can never take a code away with it.
_WARNING = re.compile(
    r"\b(?:(?:never|do\s*not|don'?t|not\s+to)\s+(?:share|disclose|reveal|give)"
    r"|never\s+(?:ask(?:s|ed)?|call(?:s|ed)?)\b|share\b(?=[^.!,;:]*\bwith\s+(?:no\s*one|nobody))"
    r"|keep\b(?=[^.!,;:]*\b(?:secret|safe|private|confidential)\b))"
    r"(?:(?!\d{4})[^.!,;:])*",
    _FLAGS,
)


def _code_runs(body: str) -> list[re.Match[str]]:
    """Digit runs that could be a code."""
    phones = [m.span() for m in _TOLL_FREE.finditer(body)]
    runs = []
    for run in _RUN.finditer(body):
        before = body[max(0, run.start() - 40) : run.start()]
        if any(start <= run.start() < end for start, end in phones) or _NOT_A_CODE.search(before):
            continue
        if _TIME.fullmatch(run.group()) and (
            _TIME_AFTER.match(body, run.end()) or _TIME_BEFORE.search(before)
        ):
            continue
        runs.append(run)
    return runs


def _bound(body: str, run: re.Match[str]) -> bool:
    before = body[max(0, run.start() - 160) : run.start()]
    return bool(
        _BOUND_BEFORE.search(before)
        or _BOUND_AFTER.match(body, run.end())
        or (_USE_BEFORE.search(before) and _USE_AFTER.match(body, run.end()))
    )


def _generic_warning(match: re.Match[str]) -> str:
    # "do not share this OTP" speaks about a code carried by this very message.
    return match.group() if re.search(r"\bthis\b", match.group(), re.IGNORECASE) else " "


def is_otp(body: str) -> bool:
    """True if the message carries a one time code. Decided in this order:

    1. a code bound to a code word is always dropped, whatever else the message says;
    2. otherwise a message about a completed transaction is kept;
    3. otherwise a code word outside a warning, plus a number that could be a code, is dropped.
    """
    runs = _code_runs(body)
    if any(_bound(body, run) for run in runs):
        return True
    if _DONE.search(_NOT_YET.sub(" ", body)):
        return False
    return bool(
        _CODE_WORD.search(_WARNING.sub(_generic_warning, body))
        and any(not _YEAR.fullmatch(run.group()) for run in runs)
    )
