"""AC3.3 and the statement parser (plan M5)."""

from __future__ import annotations

import io
import zipfile
from collections.abc import Callable
from datetime import date

import pytest

from arthashastra.parsers.files import FileError, open_document
from arthashastra.parsers.statements.parse import (
    StatementError,
    StatementLine,
    parse_statement,
    read_statement,
)

from ..statements import HEADER, ROWS, as_csv, as_pdf, as_xlsx

PASSWORD = "made up pass 1"


def lines(data: bytes, password: str | None = None) -> list[StatementLine]:
    document = open_document(data, protected=password is not None, password=password)
    return parse_statement(document)


def test_lines_of_a_statement() -> None:
    first, salary, emi, atm = lines(as_csv())
    assert first == StatementLine(
        date(2026, 12, 1), "UPI/P2M/633512345678/SWIGGY", 25000, "debit", 975000, "633512345678"
    )
    assert (salary.direction, salary.amount_paise, salary.ref_no) == (
        "credit",
        8500000,
        "HDFCN26120112345",
    )
    assert (emi.ref_no, atm.ref_no) == (None, None)  # a 4 digit number is no reference


def test_statement_formats_equivalent() -> None:
    """AC3.3."""
    assert lines(as_pdf()) == lines(as_csv()) == lines(as_xlsx())


def test_statement_over_two_pages() -> None:
    rows = [["01/12/2026", f"UPI/SHOP{n}", "", "1.00", "", f"{1000 - n - 1}.00"] for n in range(90)]
    assert len(lines(as_pdf(rows))) == 90


def test_newest_first_is_accepted() -> None:
    assert len(lines(as_csv(ROWS[::-1]))) == 4


def test_amount_and_type_columns() -> None:
    header = ["Txn Date", "Description", "Amount (INR)", "Dr/Cr", "Balance"]
    rows = [["01-Dec-26", "POS DMART", "100.00", "DR", ""], ["2026-12-02", "REFUND", "5", "CR", ""]]
    assert [(x.direction, x.amount_paise) for x in lines(as_csv(rows, header))] == [
        ("debit", 10000),
        ("credit", 500),
    ]


def test_card_amounts_without_a_suffix_are_debits() -> None:
    header = ["Date", "Transaction Details", "Amount"]
    rows = [["01/12/2026", "DMART", "100.00"], ["02/12/2026", "PAYMENT", "100.00 Cr"]]
    document = open_document(as_csv(rows, header), protected=False, password=None)
    assert [x.direction for x in parse_statement(document, card=True)] == ["debit", "credit"]
    with pytest.raises(StatementError, match="no-direction"):
        parse_statement(document)


@pytest.mark.parametrize(
    ("rows", "code"),
    [
        ([["not a date", "UPI", "", "10.00", "", ""]], "unreadable-line"),
        ([["01/12/2026", "UPI", "", "10.00", "10.00", ""]], "unreadable-line"),
        ([["01/12/2026", "UPI", "", "ten", "", ""]], "unreadable-line"),
        ([["01/12/2026", "A", "", "10.00", "", "90.00"],
          ["02/12/2026", "B", "", "10.00", "", "50.00"]], "balance-mismatch"),
        ([], "no-lines"),
    ],
)  # fmt: skip
def test_a_statement_that_cannot_be_read_exactly_is_refused(
    rows: list[list[str]], code: str
) -> None:
    with pytest.raises(StatementError, match=code):
        lines(as_csv(rows))


def test_no_table() -> None:
    with pytest.raises(StatementError, match="no-table"):
        lines(b"just some text\nwithout columns\n")


@pytest.mark.parametrize("build", [as_pdf, as_xlsx])
def test_password_choice(build: Callable[..., bytes]) -> None:
    locked, plain = build(password=PASSWORD), build()
    assert lines(locked, PASSWORD) == lines(plain) == lines(plain, "not used")
    for data, protected, password, code in (
        (locked, False, None, "password-required"),
        (locked, True, "guess", "wrong-password"),
        (locked, True, None, "password-required"),
    ):
        with pytest.raises(FileError) as error:
            open_document(data, protected=protected, password=password)
        assert error.value.code == code
        assert "guess" not in repr(error.value)
        assert error.value.__suppress_context__ or error.value.__context__ is None


def test_other_files_are_refused() -> None:
    for data in (b"\x89PNG\r\n\x1a\n\x00", b"%PDF-broken", b"PK\x03\x04broken", b""):
        with pytest.raises(FileError):
            open_document(data, protected=False, password=None)


def test_zip_bomb_is_refused() -> None:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/workbook.xml", b"0" * 150_000_000)
    with pytest.raises(FileError) as error:
        open_document(out.getvalue(), protected=False, password=None)
    assert error.value.code == "file-too-large"


def test_header_constant_is_used() -> None:
    assert lines(as_csv(header=HEADER))


def test_a_page_drawn_as_one_table_row() -> None:
    """HDFC draws every transaction of a page as ONE row with many lines in each cell."""
    from ..statements import as_merged_pdf

    merged = lines(as_merged_pdf())
    assert [(x.date, x.amount_paise, x.direction, x.balance_paise) for x in merged] == [
        (x.date, x.amount_paise, x.direction, x.balance_paise) for x in lines(as_csv())
    ]
    assert merged[1].narration.endswith("CONTINUED")  # a wrapped narration stays with its line
    assert merged[0].ref_no == "633512345678"


def _day(n: int, balance: int, direction: str = "debit") -> StatementLine:
    return StatementLine(date(2026, 12, n), "UPI/X", 100, direction, balance, None)


def test_lines_of_one_day_are_ordered_so_the_last_balance_is_the_latest() -> None:
    from arthashastra.parsers.statements.parse import same_day_order

    oldest_first = [_day(1, 900), _day(1, 800), _day(2, 700)]
    assert same_day_order(oldest_first) == [0, 1, 0]
    newest_first = [_day(2, 700), _day(1, 800), _day(1, 900)]
    assert same_day_order(newest_first) == [0, 1, 0]  # the 900 line is the earlier one that day
    # one single day, the balances say which way it runs
    one_day_new = [_day(1, 700), _day(1, 800), _day(1, 900)]
    assert same_day_order(one_day_new) == [2, 1, 0]
    one_day_old = [_day(1, 900), _day(1, 800), _day(1, 700)]
    assert same_day_order(one_day_old) == [0, 1, 2]
    assert same_day_order([]) == []


@pytest.mark.parametrize(
    "label",
    [
        "Transaction Reference",
        "Transaction Particulars",
        "Transaction Remarks",
        "Transaction Narration",
    ],
)
def test_narration_column_under_other_names(label: str) -> None:
    """A consolidated statement: two digit years, Credit before Debit, a spare blank column,
    and a zero in the unused amount column."""
    header = ["Date", label, "", "Ref.No./Chq.No.", "Credit", "Debit", "Balance"]
    rows = [
        ["02-12-26", "NEFT/ACME LTD/SALARY", "", "-", "500.00", "0", "1500.00"],
        ["03-12-26", "UPI/P2M/633512345678/FRESH MART", "", "-", "0", "120.50", "1379.50"],
    ]
    for build in (as_csv, as_pdf):
        found = lines(build(rows, header))
        assert [(x.direction, x.amount_paise, x.balance_paise) for x in found] == [
            ("credit", 50000, 150000),
            ("debit", 12050, 137950),
        ]
        assert found[0].date == date(2026, 12, 2)
        assert found[1].narration == "UPI/P2M/633512345678/FRESH MART"


def _csv(rows: list[list[str]]) -> bytes:
    import csv

    out = io.StringIO()
    csv.writer(out).writerows(rows)
    return out.getvalue().encode()


_HEAD = ["Date", "Details", "Ref No/Cheque No", "Debit", "Credit", "Balance"]
_A = ["02/12/2026", "UPI/P2M/633512345678/FRESH MART", "", "120.50", "", "879.50CR"]
_B = ["03/12/2026", "NEFT/ACME LTD/SALARY", "", "", "5,000.00", "5,879.50CR"]


def test_a_summary_row_after_the_last_line_is_not_a_payment() -> None:
    """A bank adds counts and totals under the table: money, no date, nothing after it."""
    summary = ["0.00", "2", "1", "120.50", "5,000.00", "5,879.50CR"]
    found = lines(_csv([_HEAD, _A, _B, ["Summary", "", "", "", "", ""], summary]))
    assert [(x.direction, x.amount_paise) for x in found] == [("debit", 12050), ("credit", 500000)]


def test_money_without_a_date_between_payments_is_still_refused() -> None:
    stray = ["", "something", "", "100.00", "", ""]
    with pytest.raises(StatementError, match="unreadable-line"):
        lines(_csv([_HEAD, _A, stray, _B]))


_NO_LABELS = ["", "", "", "", "", "", "Balance"]


def _unlabelled(debit_first: bool) -> list[list[str]]:
    def row(day: str, text: str, out: str, into: str, bal: str) -> list[str]:
        money = [out, into] if debit_first else [into, out]
        return [day, day, text, "-", *money, bal]

    return [
        row("02/12/2026", "UPI/P2M/633512345678/FRESH MART", "120.50", "-", "879.50CR"),
        row("03/12/2026", "NEFT/ACME LTD/SALARY", "-", "5,000.00", "5,879.50CR"),
        row("04/12/2026", "ATM WDL SOMEWHERE", "2,000.00", "-", "3,879.50CR"),
    ]


@pytest.mark.parametrize("debit_first", [True, False])
def test_columns_worked_out_when_the_header_has_no_labels(debit_first: bool) -> None:
    """The labels of some PDFs are pictures. Date, text and money columns are found from the
    data and which of the two amount columns is the debit is settled by the running balance."""
    found = lines(as_pdf(_unlabelled(debit_first), _NO_LABELS))
    assert [(x.direction, x.amount_paise, x.balance_paise) for x in found] == [
        ("debit", 12050, 87950),
        ("credit", 500000, 587950),
        ("debit", 200000, 387950),
    ]
    assert found[0].narration.startswith("UPI/P2M/")


def test_unlabelled_columns_are_refused_when_the_balance_cannot_settle_them() -> None:
    """No balance to check against means the direction would be a guess."""
    rows = [[*r[:-1], ""] for r in _unlabelled(True)]
    with pytest.raises(StatementError, match="no-table"):
        lines(as_pdf(rows, _NO_LABELS))


def test_a_second_account_in_one_file_is_set_aside_not_mixed_in() -> None:
    other = [
        ["06/11/2026", "LOAN INTEREST", "", "900.00", "", "1,000,900.00DR"],
        ["30/11/2026", "LOAN EMI", "", "", "900.00", "1,000,000.00DR"],
    ]
    data = _csv([_HEAD, _A, _B, _HEAD, *other])
    document = open_document(data, protected=False, password=None)
    result = read_statement(document)
    assert [x.amount_paise for x in result.lines] == [12050, 500000]
    assert (result.other_sections, result.other_lines) == (1, 2)
    assert len(lines(data)) == 2  # parse_statement gives the main account only


def test_a_header_repeated_on_the_next_page_continues_the_same_account() -> None:
    data = _csv([_HEAD, _A, _HEAD, _B])
    assert len(lines(data)) == 2
    assert read_statement(open_document(data, protected=False, password=None)).other_sections == 0
