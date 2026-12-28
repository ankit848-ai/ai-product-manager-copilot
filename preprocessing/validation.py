"""Rejects rows that can't be used, with the reason for each."""

from __future__ import annotations

import re

import pandas as pd

from .normalization import URL, normalise

SPAM = re.compile(r"\b(free crypto|casino|viagra|buy followers|click here to win|earn \$?\d+ (?:a|per) day|whatsapp me for)\b", re.I)
MISSING = {"", "na", "n/a", "nan", "none", "null", "nil", "-", "--", "#n/a"}


def reject_reason(text: str) -> str | None:
    norm = re.sub(r"[^\w ]+", " ", normalise(text)).strip()
    if not norm:
        return "Only a link" if URL.search(text) else "Empty"
    if SPAM.search(text):
        return "Spam"
    letters = re.sub(r"\W", "", norm)
    if len(set(letters)) <= 2 and len(re.sub(r"\W", "", text)) > 2 and letters != "ok":
        return "Not readable"
    if len(norm.split()) < 2 or len(letters) < 6:
        return "Too short"
    return None


def missing_to_empty(text: pd.Series) -> pd.Series:
    """Treats N/A, null, - and similar as no text."""
    return text.mask(text.str.lower().isin(MISSING), "")


def valid_rating(rating: pd.Series) -> pd.Series:
    number = pd.to_numeric(rating, errors="coerce")
    return number.where(number.between(1, 5))
