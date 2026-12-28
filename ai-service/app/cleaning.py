"""Pandas cleaning step: missing values, encoding, masking, validation and exact duplicates."""

from __future__ import annotations

import re

import pandas as pd

from . import text

MISSING = {"", "na", "n/a", "nan", "none", "null", "nil", "-", "--", "#n/a"}


def clean(items: list[dict]) -> pd.DataFrame:
    """One row per raw item. The unmasked text is dropped before the frame is returned."""
    df = pd.DataFrame(items, columns=["text", "rating", "customerId", "type"])
    raw = df.pop("text").fillna("").astype(str).map(text.fix_encoding)
    raw = raw.mask(raw.str.lower().isin(MISSING), "")
    df["rating"] = pd.to_numeric(df["rating"], errors="coerce")
    df["rating"] = df["rating"].where(df["rating"].between(1, 5))
    masked = raw.map(text.mask_pii)
    df["rawText"], df["piiMasked"] = masked.str[0], masked.str[1]
    df["cleanText"] = df["rawText"].map(text.normalise)
    df["language"] = df["rawText"].map(text.language)
    df["fingerprint"] = df["rawText"].map(text.fingerprint)
    df["signature"] = df["cleanText"].map(lambda t: sorted(set(re.findall(r"\w+", t))))
    df["reject"] = df["rawText"].map(text.reject_reason)
    # Identical words from different customers are separate evidence. Without IDs, only long identical texts are copies.
    known = df["customerId"].notna() & (df["customerId"] != "")
    long = df["signature"].str.len() >= 8
    repeat = df.assign(who=df["customerId"].where(known, "")).duplicated(["fingerprint", "who"]) & (known | long)
    df.loc[repeat & df["reject"].isna(), "reject"] = "Duplicate"
    return df
