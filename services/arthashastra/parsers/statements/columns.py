"""What a column of a statement or a payment list holds, from the words in its header."""

from __future__ import annotations

import re
from collections.abc import Sequence

_NOISE = {"inr", "rs", "in", "rupees", "amt", "amount", "value", "a", "c"}
_DEBIT = {"dr", "debit", "debits", "debited", "withdrawal", "withdrawals", "withdrawn", "spent"}
_CREDIT = {"cr", "credit", "credits", "credited", "deposit", "deposits", "deposited", "received"}
_DATE_WORDS = {
    "date", "dt", "time", "txn", "tran", "trans", "transaction", "transactions", "posting",
    "post", "posted", "booking", "of", "and", "on", "payment", "entry", "purchase", "spent",
    "expense", "day",
}  # fmt: skip
_AMOUNT_WORDS = {
    "amount", "amt", "transaction", "txn", "tran", "net", "total", "paid", "payment", "expense",
    "billing", "billed", "rs", "inr", "in", "rupees", "spent", "cost", "price", "of", "the",
}  # fmt: skip
# Good names for the text of a payment, best first. Used only when no usual name is there.
_TEXT_NAMES = (
    "item", "items", "expense", "expenses", "merchant", "merchant name", "payee", "paid to",
    "vendor", "shop", "store", "purpose", "spent on", "expense name", "name", "transaction",
    "activity", "title", "what", "notes", "note", "comment", "comments", "reason", "category",
)  # fmt: skip


def label(cell: object) -> str:
    """A header cell as lower case words."""
    return " ".join(re.sub(r"[^a-z]+", " ", str(cell if cell is not None else "").lower()).split())


def field_of(name: str) -> str | None:
    words = set(name.split())
    if not words:
        return None
    both = words & {"dr", "debit"} and words & {"cr", "credit"}
    if "amount" in words and not both and "type" not in words and "balance" not in words:
        # "Amount (Dr)" and "Dr Amount" are one side; "Amount (INR)" is both.
        if words & _DEBIT and not words & _CREDIT:
            return "debit"
        if words & _CREDIT and not words & _DEBIT:
            return "credit"
    if words & {"foreign", "original", "international", "usd", "limit"}:
        return None
    if name.startswith("amount"):
        return "amount"
    if "category" in words or name in ("head", "expense type", "type of expense", "expense head"):
        return "category"
    if both or "type" in words or name == "drcr":
        return "type"
    if words & {"date", "dt"} and words <= _DATE_WORDS:
        return "date"
    if name.startswith(("narration", "description", "particular", "remarks", "detail")) or (
        name in ("transaction details", "transaction description", "payment details")
    ):
        return "narration"
    # "Transaction Reference", "Transaction Particulars" and the like: the text of the
    # payment, not a date or an amount.
    if name.startswith("transaction ") and words & {
        "reference",
        "particulars",
        "remarks",
        "narration",
        "details",
        "description",
    }:
        return "narration"
    if words & {"ref", "utr", "rrn"} or name.startswith(("chq", "cheque", "ref")):
        return "ref"
    if "balance" in name:
        return "balance"
    if "withdrawal" in name or name.startswith("debit") or name in ("money out", "paid out"):
        return "debit"
    if "deposit" in name or name.startswith("credit") or name in ("money in", "paid in"):
        return "credit"
    side = words - _NOISE
    if side and side <= _DEBIT:
        return "debit"
    if side and side <= _CREDIT:
        return "credit"
    if words & {"amount", "amt", "cost", "price", "rs", "inr", "rupees"} and words <= _AMOUNT_WORDS:
        return "amount"
    return None


def columns_of(row: Sequence[object]) -> dict[str, int] | None:
    """Column of each field if this row is the header."""
    found: dict[str, int] = {}
    value_date = None
    names = [label(cell) for cell in row]
    for index, name in enumerate(names):
        if name.startswith("value d"):
            value_date = index
            continue
        field = field_of(name)
        if field:
            found.setdefault(field, index)
    if value_date is not None:
        found.setdefault("date", value_date)
    if "narration" not in found:
        text = next((names.index(n) for n in _TEXT_NAMES if n in names), None)
        if text is not None and text not in {i for f, i in found.items() if f != "category"}:
            found["narration"] = text
    complete = {"date", "narration"} <= found.keys() and (
        {"debit", "credit"} <= found.keys() or "amount" in found
    )
    return found if complete else None
