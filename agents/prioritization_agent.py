"""Prioritization agent: judges how serious each group is.

The backend turns this into visible scoring inputs (RICE and others), and the PM can change every number.
"""

from __future__ import annotations

import re

from schemas.priority_schema import Severity

SEVERE = re.compile(r"\b(?:charged?|billed|refund\w*|overcharg\w*|double.charg\w*|(?:lost|lose|losing|deleted|wiped|disappear\w*)|data loss|locked out|log(?:ged|s)? (?:me )?out|(?:can'?t|cannot|unable to|won'?t let me) (?:log|sign|cancel|pay|open)\w*|crash\w*|scam|fraud)\b", re.I)


def severity_of(texts: list[str]) -> dict:
    hits = sum(bool(SEVERE.search(t)) for t in texts)
    share = hits / max(1, len(texts))
    level = "high" if share >= 0.4 and hits >= 3 else "medium" if share >= 0.15 else "low"
    return Severity(level=level, share=round(share, 3), note=f"{hits} of {len(texts)} mention crashes, lost work, sign-in or money problems.").model_dump()
