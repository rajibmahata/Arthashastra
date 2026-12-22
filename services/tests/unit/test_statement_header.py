# ruff: noqa: E501
"""Which bank and account a statement is for, from its header (CR-028). All headers are made up."""

from __future__ import annotations

import pytest

from arthashastra.parsers.files import open_document
from arthashastra.parsers.statements.header import AccountHint, hint_from_text, read_header

from ..statements import as_csv, as_pdf, as_xlsx


@pytest.mark.parametrize(
    ("text", "bank", "last4", "kind"),
    [
        # the three banks asked for first
        (
            "HDFC BANK LIMITED\nStatement of account\nAccount No : 50100123451234\nIFSC HDFC0000123",
            "HDFC Bank",
            "1234",
            "bank",
        ),
        (
            "State Bank of India\nAccount Statement\nAccount Number : 00000012345678901\nBranch Code 1234",
            "SBI",
            "8901",
            "bank",
        ),
        (
            "Kotak Mahindra Bank\nA/c No. 1234567890\nStatement period 01-12-2026 to 31-12-2026",
            "Kotak Mahindra Bank",
            "7890",
            "bank",
        ),
        (
            "Kotak Mahindra Bank Ltd\nAccount XXXXXX4321 Savings",
            "Kotak Mahindra Bank",
            "4321",
            "bank",
        ),
        # other Indian banks
        ("ICICI Bank Limited\nAccount No: 123456789012", "ICICI Bank", "9012", "bank"),
        ("Axis Bank\nAcct No 917020012345678", "Axis Bank", "5678", "bank"),
        ("PUNJAB NATIONAL BANK\nA/c No XXXXXXXX2468", "Punjab National Bank", "2468", "bank"),
        ("Bank of Baroda\nAccount Number 29010100012345", "Bank of Baroda", "2345", "bank"),
        ("Canara Bank\nSB Account No 0123456789012", "Canara Bank", "9012", "bank"),
        ("IDFC FIRST Bank\nAccount Number: 10012345678", "IDFC First Bank", "5678", "bank"),
        ("Yes Bank\nAccount No 012345678901", "Yes Bank", "8901", "bank"),
        ("Paytm Payments Bank\nAccount No: 91XXXXXX7777", "Paytm Payments Bank", "7777", "bank"),
        (
            "AU Small Finance Bank\nAccount No 2121212121212121",
            "AU Small Finance Bank",
            "2121",
            "bank",
        ),
        # foreign banks
        ("Citibank N.A.\nAccount Number: 5012345678", "Citibank", "5678", "bank"),
        ("HSBC India\nAccount No 123-456789-006", "HSBC", "9006", "bank"),
        ("Standard Chartered Bank\nAccount No: 52712345678", "Standard Chartered", "5678", "bank"),
        ("DBS Bank India\nAccount Number 8101234567", "DBS Bank", "4567", "bank"),
        (
            "Bank of America, N.A.\nAccount number: 4455 6677 8899",
            "Bank of America",
            "8899",
            "bank",
        ),
        (
            "JPMorgan Chase Bank\nAccount Number: 000123456789",
            "JPMorgan Chase",
            "6789",
            "bank",
        ),
        (
            "Barclays Bank UK PLC\nAccount No. 12345678 Sort Code 20-00-00",
            "Barclays",
            "5678",
            "bank",
        ),
        ("Emirates NBD\nAccount Number 1013456789012", "Emirates NBD", "9012", "bank"),
        # a bank that is not in the list falls back to the name in the header
        ("First Example Bank Ltd\nAccount No 987654321", "First Example Bank Ltd", "4321", "bank"),
        # cards
        (
            "HDFC Bank Credit Cards\nStatement for HDFC Bank Credit Card\nCard No: 4567 12XX XXXX 9876",
            "HDFC Bank",
            "9876",
            "card",
        ),
        (
            "SBI Card\nCredit Card Statement\nCard Number XXXX XXXX XXXX 1122",
            "SBI Card",
            "1122",
            "card",
        ),
        ("American Express\nCard Number: XXXX-XXXXXX-45678", "American Express", "5678", "card"),
    ],
)
def test_bank_and_last_four(text: str, bank: str, last4: str, kind: str) -> None:
    assert hint_from_text(text) == AccountHint(bank, last4, kind)


@pytest.mark.parametrize(
    "text",
    [
        "",
        "Date Narration Withdrawal Deposit Balance",
        "Dear customer, the bank has changed its name",
        "Account Type: Savings\nAccount Status: Active",
        "Account No: 12/12/2026",
    ],
)
def test_nothing_is_guessed(text: str) -> None:
    hint = hint_from_text(text)
    assert hint.last4 is None
    assert hint.bank in (None,) or hint.bank.endswith("Bank")


def test_a_full_account_number_is_never_returned() -> None:
    hint = hint_from_text("HDFC Bank\nAccount No: 50100987654321")
    assert hint.last4 == "4321"
    assert "50100987654321" not in repr(hint)
    assert len(hint.last4 or "") == 4


def test_the_header_only_counts_in_the_first_lines() -> None:
    body = "\n".join(["filler"] * 60)
    assert hint_from_text(f"{body}\nHDFC Bank\nAccount No: 50100123451234") == AccountHint(
        None, None, "bank"
    )


@pytest.mark.parametrize("build", [as_csv, as_xlsx, as_pdf])
def test_header_of_a_file(build: object) -> None:
    """The test statements say "Statement of account XX1234" and nothing about the bank."""
    data = build()  # type: ignore[operator]
    kind = "csv" if build is as_csv else "xlsx" if build is as_xlsx else "pdf"
    hint = read_header(open_document(data, protected=False, password=None))
    assert hint.kind == "bank"
    assert hint.bank is None
    if kind != "pdf":
        assert hint.last4 == "1234"


def test_an_unreadable_header_is_an_empty_answer_not_an_error() -> None:
    from arthashastra.parsers.files import Document

    assert read_header(Document("pdf", b"not a pdf")) == AccountHint(None, None, "bank")


def test_a_credit_card_row_in_an_account_summary_does_not_make_it_a_card_statement() -> None:
    """A consolidated bank statement lists products, among them credit cards. It is still a bank file."""
    text = (
        "State Bank of India\nCustomer summary\nDeposit Accounts 2\nCredit Cards 0\nLoan Accounts 1"
    )
    assert hint_from_text(text).kind == "bank"
    assert (
        hint_from_text("HDFC Bank Credit Card Statement\nCard No: 4000 XXXX XXXX 1234").kind
        == "card"
    )


def test_a_fraud_warning_that_names_card_numbers_does_not_make_it_a_card_statement() -> None:
    text = "State Bank of India\nDO NOT SHARE YOUR ATM, DEBIT/CREDIT CARD NUMBER, PIN AND OTP WITH ANYONE"
    assert hint_from_text(text).kind == "bank"
