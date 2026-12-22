"""Counterparty text to a comparable name (docs/06-CLASSIFICATION-RULES.md, normalisation).

Two forms come out. ``match_text`` has the prefixes, reference numbers and dates removed and is
what the merchant directory is matched against (its patterns are exempt from suffix and city
stripping, so ``AIR INDIA`` keeps ``INDIA``). ``name`` also loses company suffixes and cities
and is what names are grouped by.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_PREFIX = re.compile(
    r"^(?:(?:UPI|IMPS|NEFT|RTGS|POS|ECOM|BIL|ONL|ACH|NACH|P2M|P2P|P2A)(?:\s+(?:DR|CR)(?=\s|$))?(?:\s+|$))+",
    re.IGNORECASE,
)
_NUMBER = re.compile(r"(?<![A-Z0-9])\d{6,}(?![A-Z0-9])", re.IGNORECASE)
_DATE = re.compile(r"(?<!\d)\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}(?!\d)")
_SUFFIX_WORDS = {"PVT", "PRIVATE", "LTD", "LIMITED", "INDIA", "IN"}
_CITIES = {
    "MUMBAI", "DELHI", "BANGALORE", "BENGALURU", "CHENNAI", "KOLKATA", "HYDERABAD", "PUNE",
    "AHMEDABAD", "JAIPUR", "LUCKNOW", "GURGAON", "GURUGRAM", "NOIDA", "THANE", "SURAT",
    "KOCHI", "INDORE", "BHOPAL", "PATNA", "NAGPUR", "CHANDIGARH",
}  # fmt: skip
_MAX_LENGTH = 200


@dataclass(frozen=True)
class Normalised:
    match_text: str
    name: str


def normalise(text: str) -> Normalised:
    """Never raises; an empty text gives empty results."""
    upper = " ".join(text[:_MAX_LENGTH].upper().replace("/", " ").split())
    upper = _PREFIX.sub("", upper)
    upper = " ".join(_DATE.sub(" ", _NUMBER.sub(" ", upper)).split()).strip(" -/:.")
    words = [w for w in re.split(r"[\s/]+", upper) if w]
    kept = [w for w in words if w not in _CITIES]
    while kept and kept[-1] in _SUFFIX_WORDS:
        kept.pop()
    return Normalised(upper, " ".join(kept))
