"""Server side SMS filter (plan M3 D1): only bank sender headers, never OTP messages."""

from __future__ import annotations

import pytest
from hypothesis import given
from hypothesis import strategies as st

from arthashastra.parsers.sms.filter import bank_header, header_code, is_otp


@pytest.mark.parametrize(
    "sender",
    ["VM-HDFCBK", "AD-HDFCBK-S", "hdfcbk", "JD-SBIINB", "VK-ICICIB-T", "AX-AXISBK", "BP-KOTAKB-G"],
)
def test_bank_headers_are_accepted(sender: str) -> None:
    assert bank_header(sender) == sender.upper()


@pytest.mark.parametrize(
    "sender",
    [
        "+919876543210",
        "9876543210",
        "56161",
        "VM-AMAZON",
        "Mom",
        "HDFCBK-9876543210",
        "VM-HDFCBK 9876543210",
        "XHDFCBK",
        "HDFCBKX",
        "VM-HDFCBK-X",
        "VM-HDFCBK-P",  # promotional
        "hdfcbk-p",
        "",
        "VM-HDFCBK\n",
    ],
)
def test_other_senders_are_rejected(sender: str) -> None:
    assert bank_header(sender) is None


@pytest.mark.parametrize("sender", ["VM-HDFCBK", "AD-HDFCBK-S", "HDFCBK", "jd-hdfcbk-t"])
def test_header_code_ignores_prefix_and_suffix(sender: str) -> None:
    accepted = bank_header(sender)
    assert accepted is not None and header_code(accepted) == "HDFCBK"


@pytest.mark.parametrize(
    "body",
    [
        "123456 is your OTP for txn of Rs 500.00 at AMAZON. Do not share it with anyone.",
        "Your OTP is 482913. Valid for 10 minutes.",
        "OTP: 4829",
        "OTP-482913 for net banking login",
        "482913 is the One Time Password for your transaction. Never share OTP.",
        "OTP for your transaction of INR 2,500.00 on card XX1234 is 774411. -HDFC Bank",
        "Use 482913 to complete your login. Do not share this OTP with anyone.",
        "Do not share OTP 482913 with anyone.",
        "Your verification code is 90817263",
        "Never share this code with anyone. 551122 is your secure code.",
        # code review list
        "DO NOT SHARE: 482913 is your OTP to add beneficiary",
        "Never share OTP with anyone. Use 482913 to login to NetBanking.",
        "Do not share it with anyone, 482913 is your OTP for login",
        "Do NOT share OTP, 482913 is your OTP for Rs 500",
        "Dear Customer, never share your OTP with anyone; OTP for txn Rs 500 is 482913",
        "Your login code for YONO is 482913. Never share it.",
        "Your MPIN reset code is 482913. Do not share it with anyone.",
        "482913 is your code to reset MPIN. Never share it.",
        # bound codes win over a transaction verb
        "482913 is your OTP. Rs 500 will be debited from A/c XX1234.",
        "OTP for Rs 500.00 to be debited from your account is 482913",
        "Rs 500 debited only after you enter OTP: 482913",
        "Your OTP to add card is 482913",
        # unbound code, no completed transaction
        "482913 - login code for NetBanking",
        "Enter the PIN below to activate your card\n482913",
        "Rs 500 will be debited. Code for this payment 482913",
    ],
)
def test_otp_messages_are_detected(body: str) -> None:
    assert is_otp(body)


@pytest.mark.parametrize(
    "body",
    [
        "Rs.500.00 debited from A/c XX1234 on 11-12-26 to VPA shop@ybl (UPI Ref 412345678901)."
        " Never share your OTP, PIN or password with anyone.",
        "INR 2,000.00 spent on card XX4321 at BIGBASKET. Do not share OTP/CVV with anyone."
        " Not you? Call 18002586161.",
        "Your A/c XX9876 is credited with Rs 85000 on 01/12/2026. Bank never asks for OTP.",
        "Rs 100 withdrawn at ATM. Avl bal Rs 2026.00. Please do not disclose OTP to anyone.",
        "Dear customer, OTP/PIN: never share with anyone. Txn on 11-12-2026 was successful.",
        "UPI txn of Rs 40 successful. Share OTP with no one.",
        "A/c XX1234 debited by Rs 1234 ref 998877665544",
        "Rs 90 debited. Never share your OTP or PIN with anyone, call 18001234 if not you",
        "INR 1500 debited from A/c XX1234. Keep your OTP and PIN secret.",
        "Rs 2500 spent on card ending 4321. Keep OTP confidential",
        # code review list
        "Rs 2500 debited via OTP verified txn on card 4321 at AMAZON on 11 Dec 2026",
        "Spent Rs 2,000 on card 4321 at AMAZON. Bank will never call you for OTP. Bal Rs 5000",
        "Txn Rs 999 at NETFLIX on Card 4321 (OTP not required, e-mandate). Avl Lmt Rs 45000",
        "INR 500 spent on ICICI Card XX1234 on 11-Dec-26 at SWIGGY. OTP/PIN never to be shared."
        " Call 1800 1080",
        # none of these numbers is a code
        "Txn of Rs 50 on A/c no. 1234 done. OTP not needed. Ref No 12345678",
        "Standing instruction set. OTP not needed. Card ending 4321, limit: 45000",
        "Mandate active from 2026. No OTP needed. Helpline: 18001234",
        "Your PIN was changed on 11 Dec 2026. If not you, call 1800 1080",
        "OTP verification is now needed above Rs 5000. SMS BLOCK 4321 to 5676712",
        "Never share OTP/PIN with anyone, Txn ID: 12345678",
        # second review: other completed wording, spaced toll free numbers, 24 hour times
        "Rs 499 charged on card XX1234 at NETFLIX at 1845 hrs. OTP not needed for e-mandate.",
        "Rs 500 transferred from A/c XX1234 to ABC on 11 Dec at 1430 hrs via OTP."
        " Not you? Call 1800 258 6161",
        "INR 230 deducted from your FASTag wallet at toll plaza 4521. OTP is never asked by bank.",
        "Txn of Rs 899 using OTP at MYNTRA on HDFC Bank Card x1234 successful."
        " Call 1800 258 6161 if not you",
        "Your card XX1234 was used for Rs 4500 with OTP at AMAZON. Not you? Call 1800 425 3800",
        "UPI txn of Rs 40 successful to merchant 4829. OTP/PIN is never asked by bank",
        "Txn of Rs. 85000 authenticated with OTP on 11-Dec-2026. Not you? Call 1800 258 6161",
        "OTP is never asked by bank. For help 1800 425 3800",
        "Mandate set up at 1845 hrs. No OTP needed.",
    ],
)
def test_bank_messages_that_only_warn_are_kept(body: str) -> None:
    assert not is_otp(body)


@given(
    code=st.from_regex(r"[0-9]{4,8}", fullmatch=True),
    template=st.sampled_from(
        [
            "{c} is your OTP. Do not share it with anyone.",
            "Your OTP is {c}",
            "OTP for Rs 10.00 txn is {c}. Never share OTP.",
            "{c} is your one time password",
            "Do not share this OTP: {c}",
        ]
    ),
)
def test_any_code_is_caught(code: str, template: str) -> None:
    assert is_otp(template.format(c=code))
