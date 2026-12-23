"""Rows of a statement that has no table lines, from where the words stand (CR-063).

Many banks draw a PDF statement, or a text file, as columns of words with nothing between them.
The header line says where each column is; every word group below goes to the column it stands
under. The same code reads both: a text file is a page whose words sit on character cells.

Nothing is decided here about money. The rows go through the same exact reader as a table, and
an amount that stands on a line without a date is handed back apart (``Layout.stray``).
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field

from arthashastra.parsers.statements.columns import columns_of

_PRICE = re.compile(r"[-+(]?(?:₹|rs\.?|inr)?[-+]?\d[\d,]*\.\d{1,2}\)?-?", re.IGNORECASE)
_MARK = re.compile(r"\(?(?:cr|dr)\.?\)?", re.IGNORECASE)
_MONEY_FIELDS = ("debit", "credit", "amount", "balance")


@dataclass(frozen=True)
class Word:
    text: str
    x0: float
    x1: float
    top: float


@dataclass
class Page:
    words: list[Word]
    gap: float  # words closer than this are one phrase
    line: float  # height of a line


@dataclass
class Layout:
    rows: list[list[object]] = field(default_factory=list)
    # Positions in ``rows`` before which money stood on a line without a date.
    stray: list[int] = field(default_factory=list)


Phrase = Word


def _lines(page: Page) -> list[list[Word]]:
    out: list[list[Word]] = []
    top = None
    for word in sorted(page.words, key=lambda w: (w.top, w.x0)):
        if top is None or word.top - top > page.line * 0.4:
            out.append([])
            top = word.top
        out[-1].append(word)
    return [sorted(line, key=lambda w: w.x0) for line in out]


def _join(words: list[Word]) -> Phrase:
    return Word(" ".join(w.text for w in words), words[0].x0, words[-1].x1, words[0].top)


def _phrases(line: list[Word], gap: float) -> list[list[Word]]:
    groups: list[list[Word]] = []
    for word in line:
        if groups and word.x0 - groups[-1][-1].x1 <= gap:
            groups[-1].append(word)
        else:
            groups.append([word])
    return groups


def _split(group: list[Word], is_date: Callable[[str], bool]) -> list[Phrase]:
    """A date in front of the text, and amounts that stand close together, are apart."""
    out: list[Phrase] = []
    for size in (3, 1):
        if len(group) > size and is_date(" ".join(w.text for w in group[:size])):
            out.append(_join(group[:size]))
            group = group[size:]
            break
    prices: list[list[Word]] = []
    for word in group:
        if _PRICE.fullmatch(word.text):
            prices.append([word])
        elif prices and len(prices[-1]) == 1 and _MARK.fullmatch(word.text):
            prices[-1].append(word)
        else:
            return [*out, _join(group)]
    return [*out, *(_join(p) for p in prices)]


def _header(lines: list[list[Word]], at: int, gap: float) -> tuple[list[Phrase], int] | None:
    """The header at this line, alone or with its second line ("Withdrawal" over "Amt")."""
    first = [_join(g) for g in _phrases(lines[at], gap)]
    if len(first) < 3:
        return None
    if columns_of([p.text for p in first]):
        # A second line of units, such as "(INR)", belongs to the header but adds nothing.
        return first, 1
    if at + 1 < len(lines):
        merged = list(first)
        for group in _phrases(lines[at + 1], gap):
            phrase = _join(group)
            under = max(
                range(len(merged)),
                key=lambda i: min(merged[i].x1, phrase.x1) - max(merged[i].x0, phrase.x0),
            )
            head = merged[under]
            if min(head.x1, phrase.x1) <= max(head.x0, phrase.x0):
                merged.append(phrase)
                continue
            merged[under] = Word(
                f"{head.text} {phrase.text}",
                min(head.x0, phrase.x0),
                max(head.x1, phrase.x1),
                head.top,
            )
        merged.sort(key=lambda p: p.x0)
        if columns_of([p.text for p in merged]):
            return merged, 2
    return None


def _column(phrase: Phrase, header: list[Phrase], fields: dict[int, str]) -> int:
    """The column a phrase stands under. An amount goes to the nearest money column; text that
    reaches over several columns belongs to the first of them."""

    def distance(i: int) -> float:
        h = header[i]
        if min(h.x1, phrase.x1) > max(h.x0, phrase.x0):
            return 0.0
        return max(h.x0 - phrase.x1, phrase.x0 - h.x1)

    if _PRICE.fullmatch(phrase.text.split(" ")[0]):
        money = [i for i, f in fields.items() if f in _MONEY_FIELDS]
        # Amounts line up on their right edge, whatever their length.
        return min(money, key=lambda i: (distance(i) > 0, abs(header[i].x1 - phrase.x1)))
    others = [i for i in range(len(header)) if fields.get(i) != "date"]
    return min(others, key=lambda i: (distance(i), header[i].x0))


def layout_rows(pages: Iterable[Page], is_date: Callable[[str], bool]) -> Layout | None:
    """None when no line of any page is a header."""
    out = Layout()
    header: list[Phrase] | None = None
    fields: dict[int, str] = {}
    for page in pages:
        lines = _lines(page)
        last = None  # top of the last line that belonged to a payment, on this page
        skip = 0
        for at, line in enumerate(lines):
            if skip:
                skip -= 1
                continue
            found = _header(lines, at, page.gap)
            if found:
                header, used = found
                labels: list[object] = [p.text for p in header]
                fields = {i: f for f, i in (columns_of(labels) or {}).items()}
                out.rows.append(labels)
                skip, last = used - 1, None
                continue
            if header is None:
                continue
            row: list[object] = [""] * len(header)
            phrases = [p for g in _phrases(line, page.gap) for p in _split(g, is_date)]
            date_at = next(i for i, f in fields.items() if f == "date")
            dated = False
            for phrase in phrases:
                if is_date(phrase.text) and not dated:
                    # A second date on the line is the value date: not needed.
                    row[date_at], dated = phrase.text, True
                    continue
                if is_date(phrase.text) and len(phrase.text) <= 12:
                    continue
                i = _column(phrase, header, fields)
                row[i] = f"{row[i]} {phrase.text}".strip()
            if dated:
                out.rows.append(row)
                last = line[0].top
                continue
            money = any(fields.get(i) in _MONEY_FIELDS and row[i] for i in range(len(row)))
            if money:
                if any(_PRICE.search(str(row[i])) for i, f in fields.items() if f in _MONEY_FIELDS):
                    out.stray.append(len(out.rows))
                last = None
                continue
            near = last is not None and line[0].top - last <= page.line * 2.2
            if near:  # the text of the payment above goes on
                out.rows.append(row)
                last = line[0].top
            else:
                last = None
    return out if header is not None else None


def text_page(text: str, max_lines: int) -> Page:
    """A plain text file as a page: one character is one unit wide, one line one unit high."""
    words = [
        Word(m[0], float(m.start()), float(m.end()), float(number))
        for number, line in enumerate(text.splitlines()[: max_lines + 1])
        for m in re.finditer(r"\S+", line.expandtabs()[:1000])
    ]
    return Page(words, 1.0, 1.0)
