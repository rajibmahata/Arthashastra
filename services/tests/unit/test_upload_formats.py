"""Every kind of file an upload may be (CR-063). All made up."""

from __future__ import annotations

import datetime as dt
import io
import zipfile
from collections.abc import Sequence

import openpyxl
import pytest
import xlwt  # type: ignore[import-untyped]
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

from arthashastra.parsers.cas.parse import Holding, _one_per_holding
from arthashastra.parsers.detect import detect
from arthashastra.parsers.excel.parse import propose, read_assets
from arthashastra.parsers.files import Document, FileError, open_document
from arthashastra.parsers.statements.header import read_header
from arthashastra.parsers.statements.parse import (
    StatementError,
    StatementLine,
    read_payment_list,
    read_statement,
)
from arthashastra.parsers.statements.spend_words import category_for

from ..statements import HEADER, ROWS, as_csv, as_xlsx

D = dt.datetime


def opened(data: bytes, password: str | None = None) -> Document:
    return open_document(data, protected=password is not None, password=password)


def read(data: bytes, *, card: bool = False) -> list[StatementLine]:
    return read_statement(opened(data), card=card).lines


def short(lines: list[StatementLine]) -> list[tuple[int, str]]:
    return [(x.amount_paise, x.direction) for x in lines]


def book(sheets: dict[str, list[list[object]]]) -> bytes:
    out = openpyxl.Workbook()
    assert out.active is not None
    out.remove(out.active)
    for name, rows in sheets.items():
        sheet = out.create_sheet(name)
        for row in rows:
            sheet.append(row)
    raw = io.BytesIO()
    out.save(raw)
    return raw.getvalue()


def as_xls() -> bytes:
    out = xlwt.Workbook()
    sheet = out.add_sheet("Statement")
    day = xlwt.easyxf(num_format_str="DD/MM/YYYY")
    for c, name in enumerate(HEADER):
        sheet.write(0, c, name)
    for r, row in enumerate(ROWS, 1):
        sheet.write(r, 0, dt.datetime.strptime(row[0], "%d/%m/%Y"), day)
        for c, cell in enumerate(row[1:], 1):
            if cell:
                sheet.write(r, c, float(cell.replace(",", "")) if c >= 3 else cell)
    raw = io.BytesIO()
    out.save(raw)
    return raw.getvalue()


def as_html() -> bytes:
    def line(cells: Sequence[str], tag: str) -> str:
        return "<tr>" + "".join(f"<{tag}>{c}</{tag}>" for c in cells) + "</tr>"

    body = line(HEADER, "th") + "".join(line(r, "td") for r in ROWS)
    head = "<table><tr><td colspan=3>HDFC BANK Ltd</td></tr></table><style>td{}</style>"
    return f"<html><body>{head}<table>{body}</table></body></html>".encode()


def as_xmlss() -> bytes:
    def line(cells: Sequence[str]) -> str:
        out = ""
        for i, c in enumerate(cells, 1):  # an empty cell is left out and the next one says so
            out += f'<Cell ss:Index="{i}"><Data ss:Type="String">{c}</Data></Cell>' if c else ""
        return f"<Row>{out}</Row>"

    return (
        '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" '
        'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="S"><Table>'
        + "".join(line(r) for r in (HEADER, *ROWS))
        + "</Table></Worksheet></Workbook>"
    ).encode()


def as_ods(spare_rows: int = 1_048_000) -> bytes:
    def cell(c: str, i: int) -> str:
        if not c:
            return "<table:table-cell/>"
        if i >= 3 and c[0].isdigit():
            value = c.replace(",", "")
            return (
                f'<table:table-cell office:value-type="float" office:value="{value}">'
                f"<text:p>{c}</text:p></table:table-cell>"
            )
        return (
            f'<table:table-cell office:value-type="string"><text:p>{c}</text:p></table:table-cell>'
        )

    rows = "".join(
        "<table:table-row>" + "".join(cell(c, i) for i, c in enumerate(r)) + "</table:table-row>"
        for r in (HEADER, *ROWS)
    )
    ns = "urn:oasis:names:tc:opendocument:xmlns:"
    content = (
        f'<office:document-content xmlns:office="{ns}office:1.0" xmlns:table="{ns}table:1.0" '
        f'xmlns:text="{ns}text:1.0"><office:body><office:spreadsheet><table:table table:name="S">'
        f'{rows}<table:table-row table:number-rows-repeated="{spare_rows}">'
        '<table:table-cell table:number-columns-repeated="16384"/></table:table-row>'
        "</table:table></office:spreadsheet></office:body></office:document-content>"
    )
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, "w") as z:
        z.writestr("mimetype", "application/vnd.oasis.opendocument.spreadsheet")
        z.writestr("content.xml", content)
    return raw.getvalue()


def as_text() -> bytes:
    widths = (12, 34, 20, 18, 18, 18)

    def line(cells: Sequence[str]) -> str:
        return "".join(
            c.rjust(w) if i >= 3 else c.ljust(w)
            for i, (c, w) in enumerate(zip(cells, widths, strict=True))
        )

    return "\n".join(["HDFC BANK Ltd", "", line(HEADER), *(line(r) for r in ROWS)]).encode()


def as_zip(data: bytes, name: str = "statement.csv") -> bytes:
    raw = io.BytesIO()
    with zipfile.ZipFile(raw, "w") as z:
        z.writestr(name, data)
    return raw.getvalue()


def as_words_pdf(rows: Sequence[Sequence[str]], header: Sequence[str] = HEADER) -> bytes:
    """A PDF with no lines around the cells: only words, the amounts lined up on the right."""
    raw = io.BytesIO()
    page = canvas.Canvas(raw, pagesize=A4)
    page.setFont("Helvetica", 7)
    left, right = (30, 90, 280), (400, 480, 560)
    y = 800.0
    for row in (["HDFC BANK Ltd"], header, *rows):
        for i, cell in enumerate(row):
            if i < 3:
                page.drawString(left[i], y, cell)
            else:
                page.drawRightString(right[i - 3], y, cell)
        y -= 12
    page.save()
    return raw.getvalue()


@pytest.mark.parametrize(
    "data",
    [
        as_xls(),
        as_html(),
        as_xmlss(),
        as_ods(),
        as_text(),
        as_zip(as_csv()),
        as_zip(as_xls(), "a.XLS"),
        as_words_pdf(ROWS),
        as_csv().decode().encode("utf-16"),
    ],
    ids=["xls", "html", "xml", "ods", "text", "zip", "zip-xls", "pdf-words", "utf16"],
)
def test_every_format_gives_the_same_lines(data: bytes) -> None:
    assert read(data) == read(as_csv())


def test_locked_files_inside_the_new_formats() -> None:
    with pytest.raises(FileError) as wrong:
        opened(as_xlsx(password="right"), "nope")
    assert wrong.value.code == "wrong-password"
    assert read(as_xlsx()) == read_statement(opened(as_xlsx(password="right"), "right")).lines


def test_what_cannot_be_read_says_why() -> None:
    for data, code in (
        (b"\x89PNG\r\n\x1a\n", "picture-file"),
        (b"\xff\xd8\xff\xe0", "picture-file"),
        (as_zip(b"x", "a.docx"), "unsupported-file"),
    ):
        with pytest.raises(FileError) as error:
            opened(data)
        assert error.value.code == code
    raw = io.BytesIO()
    page = canvas.Canvas(raw)
    page.rect(10, 10, 100, 100, fill=1)
    page.save()
    with pytest.raises(StatementError) as scan:
        read(raw.getvalue())
    assert scan.value.code == "scanned-pdf"


def test_xml_that_expands_is_refused() -> None:
    bomb = (
        b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;">]>'
        b'<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet">&b;</Workbook>'
    )
    with pytest.raises(StatementError) as error:
        read(bomb)
    assert error.value.code == "no-table"


@pytest.mark.parametrize(
    "header",
    [
        "Dr Amount,Cr Amount", "Amount (Dr),Amount (Cr)", "Dr,Cr", "Money Out,Money In",
        "Withdrawal (INR),Deposit (INR)", "Paid Out,Paid In", "Debited,Credited",
    ],
)  # fmt: skip
def test_names_of_the_two_sides(header: str) -> None:
    data = f"Txn Date,Particulars,{header},Balance\n01/12/2026,A,250.00,,9750.00\n"
    data += "02/12/2026,B,,100.00,9850.00\n"
    assert short(read(data.encode())) == [(25000, "debit"), (10000, "credit")]


def test_transaction_amount_with_a_side_column() -> None:
    data = b"Transaction Date,Description,Cr/Dr,Transaction Amount(INR)\n01/12/2026,A,CR,5.00\n"
    assert short(read(data)) == [(500, "credit")]


def test_minus_signs_say_the_side() -> None:
    data = b"Date,Description,Amount,Balance\n01/12/2026,A,-250.00,9750.00\n02/12/2026,B,100,9850\n"
    assert short(read(data)) == [(25000, "debit"), (10000, "credit")]
    # On a card the minus is the payment or the refund.
    card = b"Date,Description,Amount\n01/12/2026,SHOP,250.00\n02/12/2026,PAYMENT,-100.00\n"
    assert short(read(card, card=True)) == [(25000, "debit"), (10000, "credit")]


@pytest.mark.parametrize(
    "day",
    [
        "2026-12-01T10:00:00", "1 December 2026", "Dec 1 2026", "2026/12/01", "01/Dec/2026",
        "01Dec2026", "01-DEC-2026 10:22", "1st Dec 2026",
    ],
)  # fmt: skip
def test_ways_to_write_a_day(day: str) -> None:
    (line,) = read(f"Date,Narration,Debit,Credit\n{day},A,1.00,\n".encode())
    assert line.date == dt.date(2026, 12, 1)


@pytest.mark.parametrize("money", ["+250.00", "250/-", "250.0000", "Rs. 250.00", "250"])
def test_ways_to_write_an_amount(money: str) -> None:
    assert short(read(f"Date,Narration,Debit,Credit\n01/12/2026,A,{money},\n".encode())) == [
        (25000, "debit")
    ]


H = ["Date", "Description", "Debit", "Credit", "Balance"]


def test_a_sheet_for_each_month_is_one_account() -> None:
    april: list[list[object]] = [H, [D(2026, 4, 1), "A", 10, None, 990]]
    may: list[list[object]] = [
        H,
        [D(2026, 5, 2), "C", 20, None, 950],
        [D(2026, 5, 1), "B", 20, None, 970],
    ]
    for sheets in ({"Apr": april, "May": may}, {"May": may, "Apr": april}):
        out = read_statement(opened(book(sheets)))
        assert [x.narration for x in out.lines] == ["A", "B", "C"]
        assert out.other_sections == 0


def test_another_account_on_another_sheet_can_be_asked_for() -> None:
    data = book(
        {
            "Savings": [
                H,
                [D(2026, 4, 1), "A", 10, None, 990],
                [D(2026, 4, 2), "B", 10, None, 980],
            ],
            "Loan": [H, [D(2026, 4, 1), "EMI", None, 500, 7000]],
        }
    )
    first = read_statement(opened(data))
    assert (len(first.lines), first.other_sections, first.other_lines) == (2, 1, 1)
    second = read_statement(opened(data), section=1)
    assert [x.narration for x in second.lines] == ["EMI"]
    with pytest.raises(StatementError) as error:
        read_statement(opened(data), section=2)
    assert error.value.code == "no-section"


# ---- a PDF without table lines is read exactly or not at all


def test_words_pdf_joins_a_wrapped_text_and_drops_the_foot() -> None:
    rows = [*ROWS[:2], ["", "FOR DECEMBER"], *ROWS[2:], ["", "Total of all payments", "", "9.99"]]
    lines = read(as_words_pdf(rows))
    assert short(lines) == short(read(as_csv()))
    assert lines[1].narration == "NEFT CR ACME SOFTWARE SALARY FOR DECEMBER"


def test_words_pdf_with_a_line_that_lost_its_date_is_refused() -> None:
    header = ["Date", "Narration", "Chq/Ref No", "Withdrawal Amt", "Deposit Amt"]
    rows = [r[:5] for r in ROWS]
    rows[1] = ["", *rows[1][1:]]
    with pytest.raises(StatementError) as error:
        read(as_words_pdf(rows, header))
    assert error.value.code == "unreadable-line"


def test_words_pdf_whose_balance_does_not_follow_is_refused() -> None:
    rows = [list(r) for r in ROWS]
    rows[2][3] = "15,235.00"
    with pytest.raises(StatementError) as error:
        read(as_words_pdf(rows))
    assert error.value.code == "balance-mismatch"


# ---- the owner's own files

SPENDS: dict[str, list[list[object]]] = {
    "Apr": [
        ["Date", "Item", "Category", "Amount"],
        [D(2026, 4, 1), "Milk", "Groceries", 50],
        [D(2026, 4, 2), "HDFC Bank card fee", "Bank charges", 500.5],
        [None, "Total", None, 550.5],
    ],
    "May": [
        ["Date", "Item", "Category", "Amount", "Type"],
        [D(2026, 5, 1), "Salary", "Salary", 90000, "Income"],
    ],
}


def test_a_payment_list_is_read_from_every_sheet() -> None:
    document = opened(book(SPENDS))
    assert detect(document) == "payments"
    lines = read_payment_list(document)
    assert [(x.narration, x.amount_paise, x.direction, x.category) for x in lines] == [
        ("Milk", 5000, "debit", "Groceries"),
        ("HDFC Bank card fee", 50050, "debit", "Bank charges"),
        ("Salary", 9000000, "credit", "Salary"),
    ]


@pytest.mark.parametrize(
    ("word", "side", "key"),
    [
        ("Petrol", "debit", "spending.transport_and_fuel"),
        ("Home Loan EMI", "debit", "emi.home_loan"),
        ("Mutual Fund SIP", "debit", "investment.mutual_funds"),
        ("Salary", "credit", "income.salary"),
        ("Credit card bill", "debit", "spending.credit_card_bill"),
        ("Petrol", "credit", None),
        ("Something", "debit", None),
        (None, "debit", None),
    ],
)
def test_the_owners_word_for_a_payment(word: str | None, side: str, key: str | None) -> None:
    assert category_for(word, side) == key


def test_every_category_of_the_word_list_exists() -> None:
    from arthashastra.db.seed import load_seed_files
    from arthashastra.parsers.statements.spend_words import _INCOME, _WORDS

    known = {c.key for c in load_seed_files().categories}
    assert {k for k, _ in _WORDS} | {k for k, _ in _INCOME} <= known


@pytest.mark.parametrize(
    ("data", "kind"),
    [
        (as_csv(), "statement"),
        (as_xls(), "statement"),
        (as_words_pdf(ROWS), "statement"),
        (b"HDFC Bank credit card statement\nDate,Details,Amount\n01/12/2026,A,1.00\n", "statement"),
        (b"Name,Type,Amount\nSBI,FD,100\n", "assets"),
        (b"nothing here", "statement"),
    ],
)
def test_the_kind_of_a_file(data: bytes, kind: str) -> None:
    assert detect(opened(data)) == kind


def test_a_cas_is_recognised() -> None:
    raw = io.BytesIO()
    page = canvas.Canvas(raw)
    page.drawString(50, 800, "Consolidated Account Statement")
    page.drawString(50, 780, "CAMS KFintech")
    page.save()
    assert detect(opened(raw.getvalue())) == "cas"


def test_header_is_read_from_the_new_formats() -> None:
    assert read_header(opened(as_html())).bank == "HDFC Bank"


def test_a_tracker_keeps_loans_apart_and_reads_every_sheet() -> None:
    document = opened(
        book(
            {
                "Deposits": [
                    ["My savings", "Rajib"],
                    ["Name", "Type", "Amount", "Maturity Date"],
                    ["SBI FD", "Fixed deposit", 100000, "01/04/2027"],
                    ["SBI FD", "Fixed deposit", 200000, None],
                ],
                "Loans": [
                    ["Lender", "Outstanding", "EMI"],
                    ["Demo Bank", 570000, 18500],
                ],
                "Notes": [["call", "the", "bank"], ["on", "Monday", "at 10"]],
            }
        )
    )
    p = propose(document)
    assert p.sheet is not None and p.header_row is not None
    out = read_assets(document, sheet=p.sheet, header_row=p.header_row, columns=p.columns)
    assert [(a.name, a.kind, a.value_paise, a.emi_paise) for a in out.assets] == [
        ("SBI FD", "fd", 10000000, None),
        ("SBI FD", "fd", 20000000, None),
        ("Demo Bank", "loan", 57000000, 1850000),
    ]
    assert out.unread_sheets == ["Notes"]


def test_a_credit_card_in_a_tracker_is_owed_like_a_loan() -> None:
    document = opened(
        book(
            {
                "All": [
                    ["Name", "Amount", "Maturity Date"],
                    ["PPF", 100000, None],
                    ["HDFC Credit Card", -25000, None],
                    ["Card dues ICICI", 4000, None],
                    ["Loan given to Ravi", 7000, None],
                ]
            }
        )
    )
    p = propose(document)
    assert p.sheet is not None and p.header_row is not None
    out = read_assets(document, sheet=p.sheet, header_row=p.header_row, columns=p.columns)
    assert [(a.name, a.kind, a.value_paise) for a in out.assets] == [
        ("PPF", "ppf", 10000000),
        ("HDFC Credit Card", "loan", 2500000),
        ("Card dues ICICI", "loan", 400000),
        ("Loan given to Ravi", "other", 700000),
    ]


def test_one_share_in_two_demat_accounts_is_counted_in_full() -> None:
    a = Holding("INE1", None, "10", "100", 100000, "2026-12-01")
    b = Holding("INE1", None, "5.5", "100", 55000, "2026-12-01")
    c = Holding("INE1", "1234", "1", "100", 10000, "2026-12-01")
    (both, other) = _one_per_holding([a, b, c])
    assert (both.units, both.value_paise, other.value_paise) == ("15.5", 155000, 10000)
