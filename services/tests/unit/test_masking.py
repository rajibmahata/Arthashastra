"""Masking property tests: PII values never survive mask_for_llm (docs/07, skill secure-field)."""

from __future__ import annotations

import re
import string

from hypothesis import given, settings
from hypothesis import strategies as st

from arthashastra.security.masking import (
    TOKENS,
    mask_account,
    mask_email,
    mask_for_llm,
    mask_name,
    mask_upi,
)

# Surrounding text: printable ASCII plus a few Indian scripts and spaces.
_TEXT = st.text(
    alphabet=st.sampled_from(list(string.printable + "₹अआकखগঘ ")),
    max_size=40,
)
_DIGITS = "0123456789"
_LOWER = string.ascii_lowercase

account_numbers = st.text(alphabet=_DIGITS, min_size=9, max_size=18)
phones = st.builds(
    lambda prefix, first, rest, sep: prefix + first + rest[:4] + sep + rest[4:],
    st.sampled_from(["", "+91", "+91 ", "91", "0", "+91-"]),
    st.sampled_from("6789"),
    st.text(alphabet=_DIGITS, min_size=9, max_size=9),
    st.sampled_from(["", " ", "-"]),
)
cards = st.builds(
    lambda groups, sep: sep.join(groups),
    st.lists(st.text(alphabet=_DIGITS, min_size=4, max_size=4), min_size=4, max_size=4),
    st.sampled_from(["", " ", "-"]),
)
emails = st.builds(
    lambda local, dom, tld: f"{local}@{dom}.{tld}",
    st.text(alphabet=_LOWER + _DIGITS + "._+-", min_size=1, max_size=20).filter(
        lambda s: s[0].isalnum()
    ),
    st.text(alphabet=_LOWER + _DIGITS + "-", min_size=1, max_size=15).filter(
        lambda s: s[0].isalnum()
    ),
    st.sampled_from(["com", "in", "co.in", "org", "net"]),
)
upis = st.builds(
    lambda local, handle: f"{local}@{handle}",
    st.text(alphabet=_LOWER + _DIGITS + ".-_", min_size=2, max_size=30).filter(
        lambda s: s[0].isalnum()
    ),
    st.sampled_from(["okhdfcbank", "okaxis", "oksbi", "ybl", "paytm", "ibl", "upi", "axl"]),
)
pans = st.builds(
    lambda a, b, c: a + b + c,
    st.text(alphabet=string.ascii_uppercase, min_size=5, max_size=5),
    st.text(alphabet=_DIGITS, min_size=4, max_size=4),
    st.sampled_from(string.ascii_uppercase),
)
names = st.text(alphabet=string.ascii_letters + " ", min_size=3, max_size=30).filter(
    lambda s: len(s.strip()) >= 3
)

_TOKEN_RE = re.compile("|".join(re.escape(t) for t in TOKENS.values()))


def _without_tokens(out: str) -> str:
    # Replace tokens with a character that can never be part of a value, so the check below
    # is about the original text only.
    return _TOKEN_RE.sub("\x00", out)


def _digits_only(s: str) -> str:
    return "".join(c for c in s if c.isdigit())


def _assert_gone(value: str, out: str) -> None:
    clean = _without_tokens(out)
    assert value not in clean
    assert value.lower() not in clean.lower()


@settings(max_examples=300)
@given(_TEXT, account_numbers, _TEXT)
def test_account_numbers_never_survive(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre}{value}{post}")
    _assert_gone(value, out)


@settings(max_examples=300)
@given(_TEXT, phones, _TEXT)
def test_phones_never_survive(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre} {value} {post}")
    _assert_gone(value, out)
    # the 10 subscriber digits are gone even if separators were kept
    assert _digits_only(value)[-10:] not in _without_tokens(out)


@settings(max_examples=300)
@given(_TEXT, cards, _TEXT)
def test_cards_never_survive(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre} {value} {post}")
    _assert_gone(value, out)


@settings(max_examples=300)
@given(_TEXT, emails, _TEXT)
def test_emails_never_survive(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre} {value} {post}")
    _assert_gone(value, out)


@settings(max_examples=300)
@given(_TEXT, upis, _TEXT)
def test_upi_ids_never_survive(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre}{value}{post}")
    _assert_gone(value, out)


@settings(max_examples=300)
@given(_TEXT, pans, _TEXT)
def test_pan_never_survives(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre}{value}{post}")
    _assert_gone(value, out)


@settings(max_examples=300)
@given(_TEXT, names, _TEXT, st.lists(names, max_size=3))
def test_known_names_never_survive(pre: str, name: str, post: str, others: list[str]) -> None:
    out = mask_for_llm(f"{pre}{name}{post}", known_names=[*others, name])
    _assert_gone(name.strip(), out)


@given(_TEXT, upis, emails, pans, account_numbers, phones, names)
def test_everything_at_once(
    pre: str, upi: str, email: str, pan: str, acct: str, phone: str, name: str
) -> None:
    text = f"{pre} Paid to {name} via {upi}, mail {email}, PAN {pan}, a/c {acct}, call {phone}"
    out = mask_for_llm(text, known_names=[name])
    for v in (upi, email, pan, acct, name.strip()):
        _assert_gone(v, out)


def test_examples() -> None:
    sms = (
        "Rs 1,250.00 debited from A/c XX1234 on 10-12-26 to VPA rajib.m@okhdfcbank "
        "(UPI Ref 412345678901). Call 9876543210 or mail help@hdfcbank.com. PAN ABCDE1234F. "
        "Paid to Rajib Mahata"
    )
    out = mask_for_llm(sms, known_names=["Rajib Mahata"])
    for gone in (
        "1234",
        "rajib.m@okhdfcbank",
        "412345678901",
        "9876543210",
        "help@hdfcbank.com",
        "ABCDE1234F",
        "Rajib",
        "Mahata",
    ):
        assert gone not in out, gone
    # amounts and dates stay useful for classification
    assert "Rs 1,250.00" in out and "10-12-26" in out
    assert TOKENS["upi"] in out and TOKENS["email"] in out and TOKENS["pan"] in out


def test_masked_account_references() -> None:
    for s in ("A/c XX1234", "card ending 4321", "acct **5678", "a/c no. x9012", "XXXX3456"):
        out = mask_for_llm(f"debited {s} today")
        assert _digits_only(out) == "", (s, out)


def test_card_with_luhn_labelled_card() -> None:
    assert TOKENS["card"] in mask_for_llm("card 4111 1111 1111 1111 used")


def test_phone_label() -> None:
    assert TOKENS["phone"] in mask_for_llm("call +91 98765 43210")


def test_marker_characters_in_input_are_dropped() -> None:
    assert mask_for_llm("abc") == "abc"


def test_empty_and_blank_names() -> None:
    assert mask_for_llm("", known_names=["", "  ", "a"]) == ""
    assert mask_for_llm("abc", known_names=["", "a"]) == "abc"  # names under 2 letters ignored


def test_mask_account() -> None:
    assert mask_account("123456781234") == "xx1234"
    assert mask_account("XX1234") == "xx1234"
    assert mask_account("12") == "xxxx"
    assert mask_account("") == "xxxx"


def test_mask_upi() -> None:
    assert mask_upi("rajib.m@okhdfcbank") == "r***@okhdfcbank"
    assert mask_upi("nohandle") == "***"
    assert mask_upi("@ybl") == "***@ybl"


def test_mask_name() -> None:
    assert mask_name("Rajib  Mahata") == "R*** M***"
    assert mask_name("") == ""


def test_mask_email() -> None:
    assert mask_email("rajib@example.com") == "r***@example.com"
    assert mask_email("bad") == "***"


_SEPS = st.sampled_from([" ", "-", ".", "_"])

separated_accounts = st.builds(
    lambda groups, sep: sep.join(groups),
    st.lists(st.text(alphabet=_DIGITS, min_size=3, max_size=6), min_size=3, max_size=4),
    _SEPS,
).filter(lambda s: len(_digits_only(s)) >= 9)
separated_phones = st.builds(
    lambda first, rest, sep: first + rest[:4] + sep + rest[4:],
    st.sampled_from("6789"),
    st.text(alphabet=_DIGITS, min_size=9, max_size=9),
    _SEPS,
)
spaced_pans = st.builds(
    lambda a, b, c, s1, s2: f"{a}{s1}{b}{s2}{c}",
    st.text(alphabet=string.ascii_uppercase, min_size=5, max_size=5),
    st.text(alphabet=_DIGITS, min_size=4, max_size=4),
    st.sampled_from(string.ascii_uppercase),
    st.sampled_from(["", " ", "-", ".", "_"]),
    st.sampled_from(["", " ", "-", ".", "_"]),
)


@settings(max_examples=300)
@given(_TEXT, st.one_of(separated_accounts, separated_phones), _TEXT)
def test_numbers_with_dot_and_underscore_separators(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre} {value} {post}")
    _assert_gone(value, out)


@settings(max_examples=300)
@given(_TEXT, spaced_pans, _TEXT)
def test_spaced_pan_never_survives(pre: str, value: str, post: str) -> None:
    out = mask_for_llm(f"{pre} {value} {post}")
    _assert_gone(value, out)


def test_separator_examples() -> None:
    for s in ("1234.5678.9012", "1234_5678_9012", "98765.43210", "ABCDE 1234 F", "abcde-1234-f"):
        out = mask_for_llm(f"ref {s} end")
        assert _digits_only(out) == "", (s, out)
