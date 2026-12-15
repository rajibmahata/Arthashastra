"""Bank short codes and keywords (docs/06-CLASSIFICATION-RULES.md).

Only words from this list are kept from an SMS after it is parsed (plan M4 D1), so a stored
code can never carry personal data.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from typing import NamedTuple


class Code(NamedTuple):
    mode: str | None  # None: the code does not say how the money moved
    meaning: str
    pattern: re.Pattern[str]


def _code(
    mode: str | None, meaning: str, pattern: str, flags: re.RegexFlag = re.IGNORECASE
) -> Code:
    return Code(mode, meaning, re.compile(rf"(?<![A-Za-z0-9])(?:{pattern})(?![A-Za-z0-9])", flags))


# Order matters for mode_for: the first code with a mode wins.
CODES: dict[str, Code] = {
    "ATM WDL": _code("atm", "Cash withdrawal at an ATM", r"ATM\s*WDL"),
    "ATW": _code("atm", "Cash withdrawal at an ATM", r"ATW"),
    "NWD": _code("atm", "Cash withdrawal at another bank ATM", r"NWD"),
    "CASH WDL": _code("atm", "Cash withdrawal", r"CASH\s*WDL"),
    "ATM": _code("atm", "ATM transaction", r"ATM"),
    "UPI": _code("upi", "UPI payment", r"UPI|VPA"),
    "UPI/P2A": _code("upi", "UPI payment to a person", r"UPI/P2A"),
    "UPI/P2M": _code("upi", "UPI payment to a merchant", r"UPI/P2M"),
    "IMPS": _code("imps", "Instant bank transfer", r"IMPS"),
    "NEFT": _code("neft", "Bank transfer (NEFT)", r"NEFT"),
    "RTGS": _code("rtgs", "Large value bank transfer (RTGS)", r"RTGS"),
    "NACH DR": _code("nach", "Automatic debit mandate", r"NACH[\s-]*DR|NACH"),
    "ACH DR": _code("nach", "Automatic debit mandate", r"ACH[ ]DR"),
    "ACH-DR": _code("nach", "Automatic debit mandate", r"ACH-DR"),
    "ECS": _code("ecs", "Electronic clearing auto debit", r"ECS"),
    "SI": _code("si", "Standing instruction", r"SI", re.NOFLAG),
    "POS": _code("pos", "Card swipe at a shop", r"POS"),
    "ECOM": _code("ecom", "Online card payment", r"ECOM"),
    "ONLINE": _code("ecom", "Online card payment", r"ONLINE"),
    "BIL": _code("bill", "Bill payment", r"BIL"),
    "ONL": _code("bill", "Online bill payment", r"ONL"),
    "BPAY": _code("bill", "Bill payment", r"BPAY"),
    "BBPS": _code("bill", "Bharat Bill Payment System", r"BBPS"),
    "INFT": _code("internal", "Transfer within the bank", r"INFT"),
    "MMT": _code("internal", "Mobile money transfer within the bank", r"MMT"),
    "TPT": _code("internal", "Third party transfer within the bank", r"TPT"),
    "CHQ": _code("cheque", "Cheque", r"CHQ|CHEQUE"),
    "CLG": _code("cheque", "Cheque clearing", r"CLG"),
    "CTS": _code("cheque", "Cheque clearing", r"CTS"),
    "MANDATE": _code("nach", "Recurring payment mandate", r"MANDATE"),
    "AUTOPAY": _code("nach", "Recurring automatic payment", r"AUTO[\s-]?PAY"),
    "REV": _code(None, "Reversal of an earlier transaction", r"REV(?:ERSED?)?"),
    "RVSL": _code(None, "Reversal of an earlier transaction", r"RVSL"),
    "REVERSAL": _code(None, "Reversal of an earlier transaction", r"REVERSAL"),
    "CHRG": _code("other", "Bank charges", r"CHRGS?|CHARGES"),
    "FEE": _code("other", "Bank fee", r"FEES?"),
    "GST ON": _code("other", "Tax on a bank charge", r"GST[ ]ON"),
    "SMS CHGS": _code("other", "SMS alert charges", r"SMS\s*CHGS?"),
    "INT.PD": _code("other", "Interest paid to you", r"INT\.?\s?PD"),
    "INT CR": _code("other", "Interest credited", r"INT[ ]CR"),
    "CR INT": _code("other", "Interest credited", r"CR[ ]INT"),
    # Keywords the classification rules of M6 need. They say nothing about the mode.
    "EMI": _code(None, "Loan instalment", r"EMI"),
    "LOAN": _code(None, "Loan", r"LOAN"),
    "PPF": _code(None, "Public Provident Fund", r"PPF"),
    "NPS": _code(None, "National Pension System", r"NPS"),
    "NPS TRUST": _code(None, "National Pension System trust", r"NPS\s*TRUST"),
    "NPS CONTRIBUTION": _code(None, "Pension contribution", r"NPS\s*CONTRIBUTION"),
    "PRAN": _code(None, "Pension account number", r"PRAN(?=\W{0,3}\d)"),
    "RD": _code(None, "Recurring deposit", r"RD", re.NOFLAG),
    "FD": _code(None, "Fixed deposit", r"FD", re.NOFLAG),
    "TERM DEPOSIT": _code(None, "Term deposit", r"TERM\s*DEPOSIT"),
    "PREMIUM": _code(None, "Insurance premium", r"PREMIUM"),
    "TDS": _code(None, "Tax deducted at source", r"TDS"),
    "ADVANCE TAX": _code(None, "Advance income tax", r"ADVANCE\s*TAX"),
    "CBDT": _code(None, "Income tax department", r"CBDT"),
    "SELF ASSESSMENT": _code(None, "Self assessment tax", r"SELF\s*ASSESSMENT"),
    "CHALLAN": _code(None, "Tax challan", r"(?<!E[- ])CHALLAN"),
    "E-CHALLAN": _code(None, "Traffic fine", r"E[- ]CHALLAN"),
    "SIP": _code(None, "Monthly investment plan", r"SIP"),
    "SALARY": _code(None, "Salary", r"SALARY"),
    "CASHBACK": _code(None, "Cashback", r"CASHBACK"),
    "REFUND": _code(None, "Refund", r"REFUND(?:ED)?"),
    "CC PAYMENT": _code(None, "Credit card bill payment", r"CC\s*PAYMENT"),
    "CARD PAYMENT": _code(None, "Card bill payment", r"CARD\s*PAYMENT"),
    "AMC": _code(None, "Fund house or annual maintenance charge", r"AMC"),
}


def extract_codes(text: str) -> list[str]:
    return [name for name, code in CODES.items() if code.pattern.search(text)]


def mode_for(codes: Sequence[str]) -> str:
    for name, code in CODES.items():
        if code.mode is not None and name in codes:
            return code.mode
    return "other"
