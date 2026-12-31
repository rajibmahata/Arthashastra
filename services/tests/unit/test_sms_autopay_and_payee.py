"""Autopay alerts move no money (CR-083), and payees whose name starts with a number (CR-084).

All made up, shaped like real bank messages. test_sms_parity_fixture.py gives the same messages to
the reader on the phone.
"""

from __future__ import annotations

from datetime import datetime

import pytest

from arthashastra.parsers.sms.parse import Ignored, ParsedSms, parse_sms

RECEIVED = datetime.fromisoformat("2026-12-15T10:15:30+05:30")


@pytest.mark.parametrize(
    "body",
    [
        "AutoPay Alert!\nYour HDFC Bank Credit Card 4321 bill\nTotal Amt: Rs.750\n"
        "will be deducted from your A/C 8765 on 05/JAN/2027. Ignore if paid",
        "Your HDFC Bank Credit Card XX4321 bill of Rs.750 is due on 05-01-2027. "
        "Please ignore if already paid.",
        "Rs 750 due on Card XX4321. If payment is already received please ignore",
        "Dear Customer, your EMI of Rs 8,500 is due on 05-01-27. Please keep sufficient balance in "
        "A/c XX8765. Kindly ignore, already paid",
        "Rs.500 is getting deducted from A/c XX8765 on 05-01-27 for SIP HDFC MF",
        "Your card XX4321 will get charged Rs 199 on 05-01-27 for GOOGLE PLAY autopay",
        "E-Mandate! Rs.649.00 will be deducted on 05/01/27 For NETFLIX mandate UMN "
        "abc123@okhdfc Maintain balance -HDFC Bank",
    ],
)
def test_an_alert_of_a_later_deduction_is_not_a_payment(body: str) -> None:
    assert parse_sms(body, RECEIVED) == Ignored("upcoming")


@pytest.mark.parametrize(
    ("body", "paise", "last4"),
    [
        (
            "UPDATE: INR 750.00 debited from HDFC Bank XX8765 on 15-DEC-26. "
            "Info: CC AUTOPAY 4321. Avl bal:INR 10,000.00",
            75000,
            "8765",
        ),
        (
            "Rs 649 debited from A/c XX8765 on 15-12-26 for NETFLIX autopay. "
            "Next payment will be debited on 15-01-27",
            64900,
            "8765",
        ),
        (
            "Rs.750.00 debited from A/c XX8765 on 15-12-26 towards NACH-HDFC CARD. "
            "Ref 634912340099. Ignore if already paid elsewhere",
            75000,
            "8765",
        ),
    ],
)
def test_the_real_deduction_still_counts(body: str, paise: int, last4: str) -> None:
    result = parse_sms(body, RECEIVED)
    assert isinstance(result, ParsedSms)
    assert (result.amount_paise, result.direction) == (paise, "debit")
    assert (result.account_last4, result.account_kind) == (last4, "bank")


def _sent(to: str) -> str:
    return (
        f"Sent Rs.25.50\nFrom HDFC Bank A/C *8765\nTo {to}\nOn 15/12/26\nRef 634812345678\n"
        "Not You?\nCall 18002586161/SMS BLOCK UPI to 7308080808"
    )


@pytest.mark.parametrize(
    ("body", "payee"),
    [
        (_sent("13250 Apollo Pharmacy"), "Apollo Pharmacy"),
        (_sent("13250-Apollo Pharmacy"), "Apollo Pharmacy"),
        (_sent("24 SEVEN STORE"), "24 SEVEN STORE"),
        (_sent("1MG"), "1MG"),
        (_sent("24 MARKET STREET"), "24 MARKET STREET"),
        (_sent("THE BAKERY"), "THE BAKERY"),
        (_sent("YOUR KIRANA"), "YOUR KIRANA"),
        (_sent("CAFE @ PARK"), "CAFE @ PARK"),
        (_sent("Dr. Lal PathLabs"), "Dr. Lal PathLabs"),
        (_sent("राम स्टोर"), "राम स्टोर"),
        (_sent("MCDONALDS (CP)"), "MCDONALDS"),
        (_sent("9876543210"), None),
        (_sent("A/C *4321"), "Account ending 4321"),
        (
            "Rs 120 spent on HDFC Bank Card x4321 at 13250 APOLLO PHARMACY on 2026-12-15:10:00:00",
            "APOLLO PHARMACY",
        ),
        (
            "INR 120 debited A/c no. XX8765 15-12-26 UPI/P2M/634812345678/13250 Apollo Pharmacy",
            "Apollo Pharmacy",
        ),
        ("Rs 120 debited from A/c XX8765 at 10 pm on 15-12-26. Ref 634812345678", None),
        ("Rs 120 debited from A/c XX8765 at 1030 hrs on 15-12-26. Ref 634812345678", None),
    ],
)
def test_payee_name(body: str, payee: str | None) -> None:
    result = parse_sms(body, RECEIVED)
    assert isinstance(result, ParsedSms)
    assert result.counterparty_raw == payee
