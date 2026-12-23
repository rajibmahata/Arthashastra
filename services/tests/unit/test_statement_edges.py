"""Statement inputs that were once read wrongly or too slowly (M5 code review). All made up."""

from __future__ import annotations

import io
import time
import zipfile
import zlib
from collections.abc import Callable

import openpyxl
import pikepdf
import pytest

from arthashastra.parsers.files import Document, FileError, open_document
from arthashastra.parsers.statements.counterparty import counterparty_of
from arthashastra.parsers.statements.parse import StatementError, StatementLine, parse_statement

from ..statements import as_csv, as_pdf

PLAIN = ["Date", "Narration", "Withdrawal", "Deposit"]


def read(data: bytes, *, card: bool = False) -> list[StatementLine]:
    return parse_statement(open_document(data, protected=False, password=None), card=card)


def code_of(call: Callable[[], object]) -> str:
    with pytest.raises((StatementError, FileError)) as error:
        call()
    return error.value.code


@pytest.mark.parametrize("header", ["Debit / Credit", "Type (Cr/Dr)", "Dr/Cr", "Transaction Type"])
def test_card_payment_is_a_credit(header: str) -> None:
    rows = [["02/12/2026", "PAYMENT RECEIVED THANK YOU", "5000.00", "Cr"]]
    (line,) = read(as_csv(rows, ["Date", "Description", "Amount", header]), card=True)
    assert (line.direction, line.amount_paise) == ("credit", 500000)


def test_a_mode_column_does_not_override_the_mark() -> None:
    rows = [["01/12/2026", "SAL", "1000.00 Cr", "NEFT"]]
    (line,) = read(as_csv(rows, ["Date", "Narration", "Amount", "Type"]))
    assert line.direction == "credit"


@pytest.mark.parametrize(("amount", "kind"), [("1000.00", "NEFT"), ("1000.00 Dr", "Cr")])
def test_unclear_direction_is_refused(amount: str, kind: str) -> None:
    data = as_csv([["01/12/2026", "X", amount, kind]], ["Date", "Narration", "Amount", "Type"])
    assert code_of(lambda: read(data, card=True)) == "no-direction"


@pytest.mark.parametrize("cell", ["100\n200", "100 200"])
def test_two_amounts_never_become_one(cell: str) -> None:
    data = as_csv([["01/12/2026\n02/12/2026", "A B", cell, ""]], PLAIN)
    assert code_of(lambda: read(data)) == "unreadable-line"


def test_a_line_without_a_date_is_not_lost_to_a_footer_word() -> None:
    rows = [["01/12/2026", "A", "1.00", ""], ["", "OPENING CHARGES REVERSAL", "", "50.00"]]
    assert code_of(lambda: read(as_csv(rows, PLAIN))) == "unreadable-line"
    rows[1] = ["", "Total", "1.00", "50.00"]
    assert len(read(as_csv(rows, PLAIN))) == 1


def test_reference_is_not_the_phone_number_of_a_upi_id() -> None:
    narration = "UPI-RAMESH-919876543210@YBL-YESB0YBLUPI-412345678901-RENT"
    (line,) = read(as_csv([["01/12/2026", narration, "5000.00", ""]], PLAIN))
    assert line.ref_no == "412345678901"


@pytest.mark.parametrize("text", ["1" * 100_000 + "a", "NEFT " + "1" * 100_000 + "A"])
def test_long_numbers_cost_no_time(text: str) -> None:
    started = time.perf_counter()
    counterparty_of(text, "neft")
    (line,) = read(as_csv([["01/12/2026", text, "1.00", ""]], PLAIN))
    assert time.perf_counter() - started < 2
    assert len(line.narration) <= 500


def test_names_keep_words_and_lose_account_numbers() -> None:
    assert counterparty_of("NEFT ACME 000123456789 XXXXXX1234 PVT", "neft") == "ACME PVT"


def test_pdf_that_inflates_is_refused_quickly() -> None:
    out = io.BytesIO()
    with pikepdf.new() as pdf:
        pdf.add_blank_page()
        stream = pikepdf.Stream(pdf, b"")
        stream.write(zlib.compress(b" " * 30_000_000), filter=pikepdf.Name.FlateDecode)
        pdf.pages[0].Contents = stream
        pdf.save(out, compress_streams=False, stream_decode_level=pikepdf.StreamDecodeLevel.none)
    started = time.perf_counter()
    assert code_of(lambda: read(out.getvalue())) == "file-too-large"
    assert time.perf_counter() - started < 3
    assert read(as_pdf())  # an ordinary statement is not affected


def test_sheet_that_claims_to_be_huge() -> None:
    book = openpyxl.Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.append(PLAIN)
    for _ in range(3000):
        sheet.append(["01/12/2026", "A", 1, None])
    plain = io.BytesIO()
    book.save(plain)
    lying = io.BytesIO()
    with zipfile.ZipFile(plain) as source, zipfile.ZipFile(lying, "w") as target:
        for item in source.infolist():
            data = source.read(item)
            if item.filename.startswith("xl/worksheets/"):
                data = data.replace(b'ref="A1:D3001"', b'ref="A1:XFD3001"')
            target.writestr(item, data)
    started = time.perf_counter()
    assert len(read(lying.getvalue())) == 3000
    assert time.perf_counter() - started < 5


def test_true_in_an_amount_cell() -> None:
    book = openpyxl.Workbook()
    sheet = book.active
    assert sheet is not None
    sheet.append(PLAIN)
    sheet.append(["01/12/2026", "A", True, None])
    out = io.BytesIO()
    book.save(out)
    assert code_of(lambda: read(out.getvalue())) == "unreadable-line"


@pytest.mark.parametrize("row", [b",\n", b"01/12/2026,A,1,\n"])
def test_too_many_rows_are_refused_early(row: bytes) -> None:
    data = b"Date,Narration,Withdrawal,Deposit\n" + row * 2_000_000
    started = time.perf_counter()
    assert code_of(lambda: parse_statement(Document("csv", data))) == "too-many-lines"
    assert time.perf_counter() - started < 5


@pytest.mark.parametrize(
    ("narration", "name"),
    [
        ("NACH DR BAJAJ FINANCE LTD EMI", "BAJAJ FINANCE LTD EMI"),
        ("NEFT CR ACME SOFTWARE SALARY", "ACME SOFTWARE SALARY"),
        ("ACH-DR-LIC PREMIUM", "LIC PREMIUM"),
        ("NEFT DRISHTI OPTICALS", "DRISHTI OPTICALS"),
        ("NEFT CREDILA FINANCE", "CREDILA FINANCE"),
    ],
)
def test_the_side_of_a_bank_code_is_not_part_of_the_name(narration: str, name: str) -> None:
    assert counterparty_of(narration, "neft") == name
