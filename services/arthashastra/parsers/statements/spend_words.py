"""The owner's own word for a payment ("Petrol", "Kirana") to a category of the app (CR-063)."""

from __future__ import annotations

import re

# First match wins, so the narrow words stand above the wide ones. Keys are in categories.yaml.
_WORDS: tuple[tuple[str, str], ...] = (
    ("spending.credit_card_bill", r"(credit ?cards?|cc) (bills?|payments?|dues?)"),
    ("investment.mutual_funds", r"mutual funds?|sip|mf"),
    ("investment.stocks_and_etfs", r"stocks?|shares?|etfs?|ipo|demat"),
    ("investment.ppf", r"ppf"),
    ("investment.epf", r"epf|vpf"),
    ("investment.nps", r"nps"),
    ("investment.fd_and_rd", r"fd|rd|fixed deposit|recurring deposit"),
    ("investment.gold", r"gold|sgb"),
    ("investment.pli", r"r?pli|postal life"),
    ("investment.other_investment", r"investments?|savings?"),
    ("emi.home_loan", r"(home|housing) loan"),
    ("emi.car_loan", r"(car|vehicle|bike|auto) loan"),
    ("emi.personal_loan", r"personal loan"),
    ("emi.education_loan", r"(education|student) loan"),
    ("emi.other_loan", r"emis?|loans?"),
    ("spending.subscriptions", r"subscriptions?|ott|netflix|prime|hotstar|spotify"),
    ("spending.insurance", r"insurance|premium|lic"),
    ("spending.tax", r"tax|taxes|gst|tds"),
    ("spending.rent_and_housing", r"rent|housing|maintenance|society|home repairs?"),
    (
        "spending.bills_and_utilities",
        r"bills?|utilit(y|ies)|electricity|water|gas|lpg|internet|broadband|wifi|mobile|phone"
        r"|recharge|dth",
    ),
    (
        "spending.groceries",
        r"grocer(y|ies)|kirana|vegetables?|sabzi|milk|fruits?|ration|supermarket",
    ),
    (
        "spending.food_and_dining",
        r"food|dining|restaurants?|eating out|lunch|dinner|breakfast|snacks?|tea|coffee"
        r"|swiggy|zomato",
    ),
    (
        "spending.transport_and_fuel",
        r"petrol|diesel|fuel|transport(ation)?|cab|taxi|uber|ola|auto|bus|metro|train|parking"
        r"|commute|conveyance|toll",
    ),
    ("spending.health", r"health|medical|medicines?|doctor|hospital|pharmacy|chemist|gym"),
    ("spending.education", r"education|school|college|tuition|fees|books?|course"),
    ("spending.travel", r"travel|trips?|holiday|vacation|flights?|hotels?"),
    ("spending.entertainment", r"entertainment|movies?|games?|fun|leisure|party"),
    ("spending.shopping", r"shopping|clothes|clothing|electronics|household|amazon|flipkart"),
    ("spending.personal_care", r"personal care|salon|haircut|beauty|grooming"),
    ("spending.gifts_and_donations", r"gifts?|donations?|charity|temple|puja"),
    ("spending.fees_and_charges", r"charges?|penalty|bank fees?|interest paid"),
    ("spending.other", r"misc(ellaneous)?|others?|general"),
)
_COMPILED = tuple((key, re.compile(rf"\b(?:{words})\b", re.IGNORECASE)) for key, words in _WORDS)
_INCOME = (
    ("income.salary", re.compile(r"\b(?:salary|wages|payroll)\b", re.IGNORECASE)),
    ("income.interest", re.compile(r"\binterest\b", re.IGNORECASE)),
    ("income.dividend", re.compile(r"\bdividends?\b", re.IGNORECASE)),
    ("income.cashback", re.compile(r"\bcash ?back\b", re.IGNORECASE)),
)


def category_for(word: str | None, direction: str) -> str | None:
    """None when the word says nothing: the payment is then labelled like any other."""
    if not word:
        return None
    for key, pattern in _INCOME if direction == "credit" else _COMPILED:
        if pattern.search(word):
            return key
    return None
