"""The Pandas cleaning step, which runs the other preprocessing modules in order."""

from __future__ import annotations

import pandas as pd

from .duplicates import fingerprint, repeated, signature
from .masking import mask_pii
from .normalization import fix_encoding, language, normalise
from .validation import missing_to_empty, reject_reason, valid_rating


def clean(items: list[dict]) -> pd.DataFrame:
    """One row per raw item. The unmasked text is dropped before the frame is returned."""
    df = pd.DataFrame(items, columns=["text", "rating", "customerId", "type"])
    raw = missing_to_empty(df.pop("text").fillna("").astype(str).map(fix_encoding))
    df["rating"] = valid_rating(df["rating"])
    masked = raw.map(mask_pii)
    df["rawText"], df["piiMasked"] = masked.str[0], masked.str[1]
    df["cleanText"] = df["rawText"].map(normalise)
    df["language"] = df["rawText"].map(language)
    df["fingerprint"] = df["rawText"].map(fingerprint)
    df["signature"] = df["cleanText"].map(signature)
    df["reject"] = df["rawText"].map(reject_reason)
    df.loc[repeated(df) & df["reject"].isna(), "reject"] = "Duplicate"
    return df
