"""Wordings that were once read wrongly (M4 code review). All made up."""

from __future__ import annotations

from datetime import datetime

import pytest

from arthashastra.parsers.sms.parse import Ignored, ParsedSms, ParseFailed, parse_sms

RECEIVED = datetime.fromisoformat("2026-12-15T10:15:30+05:30")


def parse(body: str) -> ParsedSms | Ignored | ParseFailed:
    return parse_sms(body, RECEIVED)


@pytest.mark.parametrize(
    ("body", "direction", "rupees", "last4"),
    [
        # money moved: never silently ignored
        ("Your A/C XXXXX1234 has a debit by transfer of Rs 3,000.00 on 15Dec26. "
         "Avl Bal Rs 12,000.00.-SBI", "debit", 3000, "1234"),
        ("Rs 5,000 transferred from A/c XX1234 to A/c XX9876 on 15-12-26. "
         "Avl Bal Rs 20,000", "debit", 5000, "1234"),
        ("Cash deposit of Rs.10,000 in A/c XX1234 at CDM on 15-12-26. Avl Bal Rs.20,000",
         "credit", 10000, "1234"),
        # refunds of failed payments
        ("Rs 500 refund credited to A/c XX1234 for failed txn ref 634912345688",
         "credit", 500, "1234"),
        ("Refund of Rs 500 for failed transaction credited to A/c XX1234. Ref 634912340007",
         "credit", 500, "1234"),
        ("Rs 500 credited back to A/c XX1234 for failed UPI txn Ref 634912340006",
         "credit", 500, "1234"),
        # the money did leave; the refund comes as its own message
        ("UPI txn of Rs 500 unsuccessful. Amount debited from A/c XX1234 will be refunded "
         "within 48 hrs. Ref 634912340005", "debit", 500, "1234"),
        # direction
        ("RAMESH has sent Rs 500 to your A/c XX1234 via UPI. Ref 634912340021",
         "credit", 500, "1234"),
        ("Rs 500 paid to you by RAMESH credited to A/c XX1234 UPI Ref 634912340023",
         "credit", 500, "1234"),
        ("Your IMPS txn of Rs 5000 from A/c XX1234 is credited to beneficiary A/c XX9876. "
         "Ref 634912340020", "debit", 5000, "1234"),
        ("Payment of Rs 500 received from your A/c XX1234 towards AIRTEL bill. "
         "Ref 634912340022", "debit", 500, "1234"),
        # which account
        ("IMPS: Rs 5000 sent to A/c XX9876 from A/c XX1234 on 15-12-26. Ref 634912340002",
         "debit", 5000, "1234"),
        ("Rs 5000 credited to A/c XX9876 from your A/c XX1234 via NEFT", "debit", 5000, "1234"),
        ("Rs 2,000 spent on Card 4321XXXXXXXX5678 at DMART", "debit", 2000, "5678"),
        ("Spent Rs 2,000 on Card XXXX XXXX XXXX 5678 at DMART", "debit", 2000, "5678"),
        # amounts
        ("Thank you for using your Debit Card ending 1234 for a purchase worth Rs500 at DMART",
         "debit", 500, "1234"),
        ("ur A/cX1234 credited by Rs500", "credit", 500, "1234"),
        ("Iqbal paid Rs 500 to your A/c XX1234 Ref 634912340010", "credit", 500, "1234"),
        ("Low balance alert! Rs 500 debited from A/c XX1234 at ATM", "debit", 500, "1234"),
    ],
)  # fmt: skip
def test_money_that_moved(body: str, direction: str, rupees: int, last4: str) -> None:
    result = parse(body)
    assert isinstance(result, ParsedSms), result
    assert (result.direction, result.amount_paise, result.account_last4) == (
        direction,
        rupees * 100,
        last4,
    )


@pytest.mark.parametrize(
    "body",
    [
        "Your UPI txn of Rs 500 to abc@ybl failed. If debited, amount will be reversed in "
        "3 days. A/c XX1234 Ref 634912340004",
        "Txn of Rs 500 from A/c XX1234 failed. Amount not debited.",
    ],
)
def test_failed_payment_records_nothing(body: str) -> None:
    assert parse(body) == Ignored("declined")


@pytest.mark.parametrize(
    "body",
    [
        "Autopay of Rs 199 for JIO executed successfully from A/c XX1234 on 15-12-26",
        "Your mandate payment of Rs 649.00 for NETFLIX is successful from A/c XX1234.",
        "Pre-approved loan of Rs 5,00,000 can be credited instantly to your A/c XX1234. Apply now",
        "Get Rs 250 cashback credited on your first ATM withdrawal this month. T&C apply",
        "Withdraw cash at any ATM free! Rs 10,000 withdrawn limit raised for your Debit Card.",
        "Rs 99999999999999999999 debited from A/c XX1234 Ref 634912340099",
    ],
)
def test_uncertain_messages_are_kept_for_a_look(body: str) -> None:
    assert isinstance(parse(body), ParseFailed), parse(body)


def test_overdraft_balance_is_negative() -> None:
    result = parse("Rs 500.00 debited from A/c XX1234. Avl Bal: Rs.1,200.00 DR")
    assert isinstance(result, ParsedSms)
    assert result.balance_after_paise == -120000


def test_date_without_time_keeps_the_time_of_arrival() -> None:
    result = parse("Rs 2,000 spent on Card XX5678 at DMART on 14-12-26")
    assert isinstance(result, ParsedSms)
    assert result.occurred_at == datetime.fromisoformat("2026-12-14T10:15:30+05:30")


def test_counterparty_has_no_leading_filler() -> None:
    result = parse("Rs 500 credited to A/c XX1234 by transfer from RAHUL on 15-12-26")
    assert isinstance(result, ParsedSms)
    assert result.counterparty_raw == "RAHUL"


@pytest.mark.parametrize(
    ("tail", "payee"),
    [("to VPA zomato@ybl.", "zomato@ybl"), ("to VPA zomato@ybl on 15-12-26", "zomato@ybl")],
)
def test_upi_id_before_a_full_stop(tail: str, payee: str) -> None:
    result = parse(f"Rs 250.00 debited from A/c XX1234 {tail}")
    assert isinstance(result, ParsedSms)
    assert result.counterparty_raw == payee


@pytest.mark.parametrize(
    ("body", "card_type"),
    [
        ("Rs 500.00 spent on HDFC Bank Debit Card 9999 at DMART on 15-12-26", "debit"),
        ("Spent Rs.1,234.00 On HDFC Bank Credit Card 5678 At AMAZON On 2026-12-14", "credit"),
        ("Spent Rs.1,234.00 On HDFC Bank Card 5678 At AMAZON On 2026-12-14", None),
        ("Rs 250.00 debited from A/c XX1234 on 15-12-26 to SWIGGY via UPI", None),
    ],
)
def test_card_type(body: str, card_type: str | None) -> None:
    result = parse(body)
    assert isinstance(result, ParsedSms)
    assert result.card_type == card_type
