"""D5 and D6: account labels and payment ID values that could carry a full number are refused."""

from __future__ import annotations

import uuid

import pytest
from hypothesis import given
from hypothesis import strategies as st
from pydantic import ValidationError

from arthashastra.api.schemas.accounts import AccountIn, PaymentIdIn, payment_value


def _account(**kw: object) -> AccountIn:
    return AccountIn.model_validate({"kind": "bank", "institution": "HDFC", "last4": "1234", **kw})


@pytest.mark.parametrize(
    "value",
    [
        "12345",
        "HDFC 50100123456789",
        "acct 1234 5678 9012",
        "1234-56789",
        "no.1.2.3.4.5",
        "1,2345",
        "12:34:56",
        "1234+5678",
        "\uff11\uff12\uff13\uff14\uff15",  # full width digits
    ],
)
@pytest.mark.parametrize("field", ["institution", "display_name"])
def test_long_digit_runs_rejected(field: str, value: str) -> None:
    with pytest.raises(ValidationError):
        _account(**{field: value})


@pytest.mark.parametrize("value", ["HDFC 1234", "Salary account", "Card 2024", "SBI  Main"])
def test_ordinary_labels_accepted(value: str) -> None:
    out = _account(display_name=value, institution=value)
    assert out.display_name == " ".join(value.split())


@pytest.mark.parametrize("value", ["", "   ", "a\x00b", "a\ud800b", "x" * 65, "a\u200bb"])
def test_blank_and_control_characters_rejected(value: str) -> None:
    with pytest.raises(ValidationError):
        _account(institution=value)


@pytest.mark.parametrize("kind", ["bank", "card"])
def test_bank_and_card_need_last4(kind: str) -> None:
    with pytest.raises(ValidationError):
        AccountIn.model_validate({"kind": kind, "institution": "HDFC"})


def test_wallet_needs_no_last4() -> None:
    assert AccountIn.model_validate({"kind": "wallet", "institution": "Paytm"}).last4 is None


@pytest.mark.parametrize(
    ("kind", "value", "stored"),
    [
        ("upi", "name@okhdfc", "name@okhdfc"),
        ("upi", " Name.S@OkHDFC ", "name.s@okhdfc"),
        ("upi", "9876543210@ybl", "9876543210@ybl"),
        ("upi", "919876543210@paytm", "919876543210@paytm"),
        ("card", "4321", "4321"),
        ("wallet", "9876543210@paytm", "9876543210@paytm"),
        ("wallet", "3210", "3210"),
    ],
)
def test_payment_values_accepted(kind: str, value: str, stored: str) -> None:
    assert payment_value(kind, value) == stored


@pytest.mark.parametrize(
    ("kind", "value"),
    [
        ("upi", "50100123456789@HDFC0000001.ifsc.npci"),
        ("upi", "123@HDFC0000001.IFSC.NPCI"),
        ("upi", "name@icic0000001.ifsc.npci"),
        ("upi", "123456789@sbin0000001.ifsc.npci."),
        # a bare 10 digit name part must look like a mobile number
        ("upi", "1234567890@ybl"),
        ("upi", "50-100-12345@ybl"),
        ("wallet", "5010012345@paytm"),
        ("upi", "name@bank-"),
        ("upi", "4111111111111111@icici"),
        ("upi", "cc.4111-1111-1111-1111@axisbank"),
        ("upi", "50100123456789@hdfcbank"),
        ("upi", "no-handle"),
        ("upi", "a@"),
        ("upi", "two@at@signs"),
        ("card", "4111111111111111"),
        ("card", "12345"),
        ("card", "xx1234"),
        ("wallet", "9876543210"),
        ("wallet", "50100123456789"),
        ("vpa", "name@okhdfc"),
    ],
)
def test_payment_values_rejected_without_echo(kind: str, value: str) -> None:
    with pytest.raises(ValidationError) as err:
        PaymentIdIn.model_validate({"kind": kind, "value": value})
    for e in err.value.errors():
        assert value not in e["msg"]


@given(st.text(alphabet="0123456789", min_size=5, max_size=19))
def test_card_never_takes_more_than_four_digits(number: str) -> None:
    with pytest.raises(ValidationError):
        PaymentIdIn(kind="card", value=number, account_id=uuid.uuid4())
