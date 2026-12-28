"""Finds repeats. Identical words from different customers are separate evidence and are kept."""

from __future__ import annotations

import hashlib
import re

import pandas as pd


def fingerprint(text: str) -> str:
    return hashlib.sha1(re.sub(r"[^\w]+", " ", text.lower()).strip().encode()).hexdigest()


def signature(clean: str) -> list[str]:
    """The distinct words of an item. The backend compares these to find near-duplicates."""
    return sorted(set(re.findall(r"\w+", clean)))


def repeated(df: pd.DataFrame) -> pd.Series:
    """Exact repeats by the same customer. Without customer IDs, only long identical texts count."""
    known = df["customerId"].notna() & (df["customerId"] != "")
    long = df["signature"].str.len() >= 8
    return df.assign(who=df["customerId"].where(known, "")).duplicated(["fingerprint", "who"]) & (known | long)
