"""Hides personal details before anything is stored or sent to a language model."""

from __future__ import annotations

import re

EMAIL = re.compile(r"\b[\w.%+-]+@[\w-]+(?:\.[\w-]+)+\b")
CARD = re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)")
PHONE = re.compile(r"(?<![\w.])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?)?\d{2,5}(?:[\s.-]?\d{2,5}){1,4}(?![\w.])")
IP = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
# Names are only masked where the wording introduces a person. Free-floating names need review.
NAME_WORD = r"[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}"
NAME = re.compile(
    rf"((?i:\bmy name is|\bmy name's|\bthis is|\bregards,?|\bthanks,|\bsincerely,?|\bcontact|\bcall|\bspoke (?:to|with)|\bagent|\bmr\.?|\bmrs\.?|\bms\.?|\bdr\.?)\s+)({NAME_WORD})"
)
NAME_LOWER = re.compile(r"(?i)(\bmy name is\s+)([a-z]+(?:\s+(?!and\b|my\b|i\b|the\b|from\b)[a-z]+)?)")
NOT_NAMES = {
    "Support", "Customer", "Service", "The", "This", "My", "App", "Android", "Google", "Team", "Quality",
    "Center", "Centre", "Care", "Best", "Good", "Bad", "Very", "Not", "Slack", "Jira", "Mobile",
}


def mask_pii(text: str) -> tuple[str, int]:
    """Replace personal details with labels. Returns the masked text and how many were masked."""
    count = 0

    def swap(label: str):
        def inner(_m: re.Match) -> str:
            nonlocal count
            count += 1
            return label
        return inner

    text = EMAIL.sub(swap("[email]"), text)
    text = IP.sub(swap("[ip]"), text)
    text = CARD.sub(swap("[number]"), text)

    def phone(m: re.Match) -> str:
        nonlocal count
        digits = re.sub(r"\D", "", m.group())
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", m.group()) or not 10 <= len(digits) <= 13:
            return m.group()
        count += 1
        return "[phone]"

    text = PHONE.sub(phone, text)

    def name(m: re.Match) -> str:
        nonlocal count
        if m.group(2).split()[0] in NOT_NAMES:
            return m.group()
        count += 1
        return f"{m.group(1)}[name]"

    text = NAME.sub(name, text)
    text = NAME_LOWER.sub(name, text)
    return text, count
