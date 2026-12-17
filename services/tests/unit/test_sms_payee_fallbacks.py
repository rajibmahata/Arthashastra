"""Bank wordings that carry the other side only in a code, an account tail or a mobile mask.

These left the payee empty (shown as unknown). All made up, shaped like real bank messages (CR-026).
"""

from __future__ import annotations

from datetime import datetime

import pytest

from arthashastra.parsers.sms.parse import ParsedSms, parse_sms

RECEIVED = datetime.fromisoformat("2026-12-15T10:15:30+05:30")


@pytest.mark.parametrize(
    ("body", "direction", "payee"),
    [
        # a mandate debit (NACH) names no one: say what it is
        (
            "Dear Customer, Your A/C XXXXX123456 has a debit by NACH of Rs 4,500.00 on 15/12/26. "
            "Avl Bal Rs 20,000.00. Download YONO - SBI",
            "debit",
            "NACH debit",
        ),
        # the name sits after the mandate code
        (
            "INR 1,200.00 is credited to your Account XXXXXX1234 on 15/12/2026 towards "
            "NACH-ECS-ACME INSURANCE LIMITED Kotak Bank",
            "credit",
            "ACME INSURANCE LIMITED",
        ),
        (
            "INR 800.00 is credited to your Account XXXXXX1234 on 15/12/2026 towards "
            "NACH-123456-SAMPLE FINANCE Kotak Bank",
            "credit",
            "SAMPLE FINANCE",
        ),
        # the name follows a masked mobile number
        (
            "Dear Customer, Your a/c no. XXXXXXXX1234 is credited by Rs.2,000.00 on 15-12-26 "
            "by a/c linked to mobile 9XXXXXX567-ASHA RAO (IMPS Ref no 634912345678).-SBI",
            "credit",
            "ASHA RAO",
        ),
        # the name sits between hyphens after the mode
        (
            "Received! INR 3,000.00 in HDFC Bank A/c xx1234 On 15-12-26 For IMPS -ASHA RAO- "
            "634912345678 Avl bal INR 9,000.00",
            "credit",
            "ASHA RAO",
        ),
        # only an account tail is given: say that
        (
            "HDFC Bank:Rs. 1500.00 debited from a/c *1234 on 15/12/26 to a/c **5678 "
            "(UPI Ref No. 634912345678). Not you? Call on 18002586161 to report",
            "debit",
            "Account ending 5678",
        ),
        (
            "Dear Customer, Your a/c no. XXXXXXXX1234 is debited for Rs.900.00 on 15-12-26 and "
            "a/c XXXXXXX678 credited (IMPS Ref no 634912345678). -SBI",
            "debit",
            "Account ending 678",
        ),
        (
            "HDFC Bank - INR 2,500.00 debited from HDFC Bank A/c XX1234 on 15-12-26 "
            "to A/c xxxxxxx5678. "
            "(Ref. 634912345678) Avl bal:INR 9,000.00 Not you?Call 18002586161",
            "debit",
            "Account ending 5678",
        ),
        # no name at all: how it moved, not "unknown"
        (
            "HDFC Bank : NEFT money transfer Ref HDFCH26123456 for INR 25,000.00 has been "
            "credited to A/c XX1234 on 15-12-26 at 10:15:30",
            "credit",
            "NEFT transfer",
        ),
        (
            "Dear Customer, Your A/C XXXXX123456 has a debit by transfer of Rs 600.00 on 15/12/26. "
            "Avl Bal Rs 5,000.00.-SBI",
            "debit",
            "Bank transfer",
        ),
    ],
)
def test_payee_is_found(body: str, direction: str, payee: str) -> None:
    out = parse_sms(body, RECEIVED)
    assert isinstance(out, ParsedSms), out
    assert out.direction == direction
    assert out.counterparty_raw == payee


def test_a_named_payee_still_wins_over_the_fallbacks() -> None:
    out = parse_sms(
        "Rs.500.00 debited from a/c *1234 on 15-12-26 to VPA shop@ybl (UPI Ref 634912345678)",
        RECEIVED,
    )
    assert isinstance(out, ParsedSms)
    assert out.counterparty_raw == "shop@ybl"
