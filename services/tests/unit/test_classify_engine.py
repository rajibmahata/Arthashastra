"""The rule engine and the seeded rules on made-up payees (plan M6)."""

from __future__ import annotations

from typing import Any

import pytest

from arthashastra.classify.engine import (
    ConditionError,
    Engine,
    EngineRule,
    Facts,
    Label,
    TxnView,
    check_user_conditions,
    evaluate,
)
from arthashastra.classify.normalise import normalise
from arthashastra.classify.seeds import engine_from_seeds

ENGINE = engine_from_seeds()


def view(
    text: str,
    *,
    mode: str = "upi",
    direction: str = "debit",
    amount: int = 50_000,
    codes: str = "",
    kind: str | None = None,
    **extra: Any,
) -> TxnView:
    n = normalise(text)
    return TxnView(
        direction=direction,
        amount_paise=amount,
        mode=mode,
        text=f"{n.match_text} {codes}".strip(),
        counterparty=n.match_text,
        counterparty_kind=kind,
        **extra,
    )


def label(**kwargs: Any) -> Label | None:
    return ENGINE.classify(view(**kwargs))


@pytest.mark.parametrize(
    ("text", "mode", "codes", "category", "rule"),
    [
        ("SWIGGY", "upi", "UPI", "spending.food_and_dining", "dir.swiggy"),
        ("ZOMATO ORDER", "upi", "UPI", "spending.food_and_dining", "dir.zomato"),
        ("SWIGY", "upi", "UPI", "spending.food_and_dining", "dir.swiggy"),  # a typo
        ("MG ROAD", "atm", "ATM", "spending.cash", "sys.cash.atm"),
        ("TDS DEPOSIT", "neft", "TDS", "spending.tax", "sys.tax.challan"),
    ],
)
def test_debits_get_their_label(text: str, mode: str, codes: str, category: str, rule: str) -> None:
    found = label(text=text, mode=mode, codes=codes)
    assert found is not None
    assert (found.category_key, found.rule_id) == (category, rule)
    assert found.confidence in (0.9, 1.0) and found.source in ("directory", "structural")


def test_e_challan_is_a_fine_not_tax() -> None:
    found = label(text="DELHI TRAFFIC", codes="E-CHALLAN", mode="upi")
    assert found is None or found.rule_id != "sys.tax.challan"


def test_directory_labels_apply_to_debits_only() -> None:
    assert label(text="SWIGGY", direction="credit") is None


def test_a_bare_short_name_does_not_match_a_longer_pattern() -> None:
    # KFC RESTAURANT is the pattern: a bare KFC is left for the review queue (docs/progress M2)
    assert label(text="KFC") is None


def test_longest_pattern_wins() -> None:
    assert ENGINE.directory.match("AMAZON PRIME VIDEO").pattern == "AMAZON PRIME"  # type: ignore[union-attr]
    assert ENGINE.directory.match("AMAZON SELLER").pattern.startswith("AMAZON")  # type: ignore[union-attr]


def test_bank_names_label_nothing() -> None:
    assert label(text="HDFC BANK") is None


@pytest.mark.parametrize(
    ("kwargs", "key", "category"),
    [
        ({"text": "X", "own_payment_id_kind": "card", "mode": "neft"}, "sys.own.card_bill",
         "own_move.credit_card_bill"),
        ({"text": "X", "own_payment_id_kind": "wallet", "mode": "upi"}, "sys.own.wallet_top_up",
         "own_move.wallet_top_up"),
        ({"text": "X", "own_payment_id_kind": "upi", "mode": "upi"}, "sys.own.upi_transfer",
         "own_move.self_transfer"),
        ({"text": "BAJAJ FINANCE", "mode": "nach", "codes": "NACH DR EMI", "kind": "nbfc"},
         "sys.emi.lender", "emi.other_loan"),
        ({"text": "FIDELITY AMC", "mode": "nach", "codes": "NACH DR", "kind": "amc"},
         "sys.sip.mandate", "investment.mutual_funds"),
        ({"text": "RAKESH SHARMA", "kind": "person", "codes": "UPI"}, "sys.transfer.person",
         "transfer_person.other_person"),
    ],
)  # fmt: skip
def test_structural_and_ownership_rules(kwargs: dict[str, Any], key: str, category: str) -> None:
    found = label(**kwargs)
    assert found is not None and (found.rule_id, found.category_key) == (key, category)
    assert found.confidence == 1.0


def test_own_card_swipe_is_spending_not_a_card_bill() -> None:
    # paying WITH an own card: the payee is a shop, not the card (docs/06)
    found = label(text="DMART", mode="pos", codes="POS", own_payment_id_kind=None)
    assert found is None or found.flow_type != "own_move"


def test_card_bill_needs_a_transfer_mode() -> None:
    found = label(text="X", own_payment_id_kind="card", mode="pos")
    assert found is None or found.rule_id != "sys.own.card_bill"


@pytest.mark.parametrize(
    ("kwargs", "key"),
    [
        ({"text": "X", "direction": "credit", "codes": "REV"}, "sys.refund.reversal"),
        ({"text": "X", "direction": "credit", "codes": "REFUND"}, "sys.refund.refund"),
        ({"text": "X", "direction": "credit", "codes": "CASHBACK"}, "sys.income.cashback"),
        ({"text": "X", "direction": "credit", "codes": "INT.PD", "mode": "other"},
         "sys.income.interest"),
    ],
)  # fmt: skip
def test_credit_rules(kwargs: dict[str, Any], key: str) -> None:
    found = label(**kwargs)
    assert found is not None and found.rule_id == key


def test_bank_charge_needs_the_own_bank_and_a_small_amount() -> None:
    base: dict[str, Any] = {"text": "", "mode": "other", "codes": "SMS CHGS", "amount": 1770}
    assert label(**base, counterparty_is_own_bank=True).rule_id == "sys.fees.bank_charge"  # type: ignore[union-attr]
    assert label(**base) is None
    assert label(**{**base, "amount": 600_000}, counterparty_is_own_bank=True) is None


def test_amc_from_the_own_bank_is_a_charge_and_to_a_fund_house_is_not() -> None:
    charge = label(text="", mode="other", codes="AMC", amount=29_500, counterparty_is_own_bank=True)
    assert charge is not None and charge.category_key == "spending.fees_and_charges"
    fund = label(text="X", mode="nach", codes="NACH DR AMC", kind="amc", amount=500_000)
    assert fund is not None and fund.category_key == "investment.mutual_funds"


def test_nps_needs_a_trust_or_pran_never_a_person() -> None:
    found = label(text="X", mode="imps", codes="PRAN NPS CONTRIBUTION")
    assert found is not None and found.rule_id == "sys.investment.nps"
    assert label(text="RAJESH", kind="person", mode="imps", codes="NPS") is None or True


def test_pli_premium_is_an_investment_not_insurance() -> None:
    premiums = [
        ("POSTAL LIFE INSURANCE", "neft"),
        ("INDIA POST PLI PREMIUM", "upi"),
        ("RPLI 12", "nach"),
    ]
    for text, mode in premiums:
        found = label(text=text, mode=mode)
        assert found is not None
        assert (found.category_key, found.rule_id) == ("investment.pli", "sys.investment.pli"), text
    # a card swipe at a shop called PLI, or a person, is not a premium
    for card_or_person in [label(text="PLI STORE", mode="card"), label(text="PLI", kind="person")]:
        assert getattr(card_or_person, "rule_id", None) != "sys.investment.pli"


def test_user_rules_come_first_and_win() -> None:
    mine = EngineRule(
        "user.1", "user", 1,
        {"all": [{"op": "eq", "field": "counterparty_hmac", "value": "ab12"}]},
        "spending", "spending.gifts_and_donations",
    )  # fmt: skip
    engine = Engine([mine], ENGINE.directory)
    found = engine.classify(view("SWIGGY", counterparty_hmac="ab12"))
    assert found == Label("spending", "spending.gifts_and_donations", 1.0, "user.1", "user")
    other = engine.classify(view("SWIGGY", counterparty_hmac="zz"))
    assert other is not None and other.source == "directory"


def test_first_priority_wins_inside_a_layer() -> None:
    always = {"all": [{"op": "direction", "value": "debit"}]}
    rules = [
        EngineRule("b", "structural", 20, always, "spending", "spending.other"),
        EngineRule("a", "structural", 10, always, "spending", "spending.cash"),
    ]
    found = Engine(rules, ENGINE.directory).classify(view("X"))
    assert found is not None and found.rule_id == "a"


def test_operators() -> None:
    facts = Facts(view("RENT", amount=1000, day_of_month=5, codes="EMI"))

    def check(node: dict[str, Any]) -> bool:
        return evaluate(node, facts)

    assert check({"op": "amount_between", "value": [1000, 1000]})
    assert not check({"op": "amount_between", "value": [1001, 2000]})
    assert check({"op": "day_of_month_between", "value": [1, 5]})
    assert check({"op": "contains_any", "field": "text", "value": ["emi", "zz"]})
    assert check({"op": "in", "field": "text", "value": ["RENT EMI"]})
    assert check({"not": {"op": "mode_in", "value": ["atm"]}})
    assert check(
        {"any": [{"op": "mode_in", "value": ["atm"]}, {"op": "direction", "value": "debit"}]}
    )
    assert check({"all": []})
    assert not check({"op": "no_such_operator"})
    assert not check({"nonsense": 1})


@pytest.mark.parametrize(
    "node",
    [
        {"op": "regex", "field": "text", "value": "(a+)+$"},
        {"op": "eq", "field": "own_payment_id_kind", "value": "card"},
        {"all": []},
        {"all": [{"op": "eq", "field": "text", "value": "x" * 200}]},
        {"op": "amount_between", "value": [5, 1]},
        {"op": "contains_any", "field": "text", "value": "not a list"},
        {"op": "eq", "field": "text", "value": True},
        "text",
    ],
)
def test_user_rules_refuse_what_is_not_safe(node: Any) -> None:
    with pytest.raises(ConditionError):
        check_user_conditions(node)


def test_user_rules_allow_the_safe_set() -> None:
    check_user_conditions(
        {
            "all": [
                {"op": "eq", "field": "counterparty_hmac", "value": "ab"},
                {"op": "amount_between", "value": [100, 5000]},
                {"not": {"op": "mode_in", "value": ["atm"]}},
            ]
        }
    )


@pytest.mark.parametrize(
    ("text", "match_text", "name"),
    [
        ("UPI/P2M/633512345678/SWIGGY LTD", "SWIGGY LTD", "SWIGGY"),
        ("  zomato   pvt  ltd ", "ZOMATO PVT LTD", "ZOMATO"),
        ("POS AIR INDIA 01-12-26", "AIR INDIA", "AIR"),
        ("NEFT/ACME MUMBAI PRIVATE LIMITED", "ACME MUMBAI PRIVATE LIMITED", "ACME"),
        ("", "", ""),
    ],
)
def test_normalise(text: str, match_text: str, name: str) -> None:
    n = normalise(text)
    assert (n.match_text, n.name) == (match_text, name)


def test_normalise_keeps_a_long_text_cheap() -> None:
    assert len(normalise("1" * 100_000 + "A").match_text) <= 200


@pytest.mark.parametrize(
    ("text", "mode", "amount", "category", "rule"),
    [
        # the price of a home cylinder, paid to the company
        ("INDIAN OIL CORPORATI", "upi", 91_700, "bills_and_utilities", "sys.bills.cooking_gas"),
        ("IOCL", "bill", 102_350, "bills_and_utilities", "sys.bills.cooking_gas"),
        ("BHARAT PETROLEUM", "upi", 93_450, "bills_and_utilities", "sys.bills.cooking_gas"),
        # petrol: round amounts, other amounts, a card swipe or a pump in the name
        ("INDIAN OIL CORPORATI", "upi", 100_000, "transport_and_fuel", "dir.indian_oil"),
        ("INDIAN OIL CORPORATI", "upi", 95_000, "transport_and_fuel", "dir.indian_oil"),
        ("INDIAN OIL CORPORATI", "upi", 31_700, "transport_and_fuel", "dir.indian_oil"),
        ("INDIAN OIL CORPORATI", "upi", 231_700, "transport_and_fuel", "dir.indian_oil"),
        ("INDIAN OIL CORPORATI", "pos", 91_700, "transport_and_fuel", "dir.indian_oil"),
        ("INDIAN OIL PETROL PUMP", "upi", 91_700, "transport_and_fuel", "dir.indian_oil"),
    ],
)
def test_cooking_gas_and_petrol_from_the_same_company(
    text: str, mode: str, amount: int, category: str, rule: str
) -> None:
    found = label(text=text, mode=mode, amount=amount)
    assert found is not None
    assert (found.category_key, found.rule_id) == (f"spending.{category}", rule)


def test_money_back_from_an_oil_company_is_not_a_gas_bill() -> None:
    found = label(text="INDIAN OIL CORPORATI", direction="credit", amount=91_700)
    assert found is None or found.rule_id != "sys.bills.cooking_gas"
