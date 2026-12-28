"""Checks every claim against the customer feedback it cites."""

from __future__ import annotations

import re

from preprocessing.normalization import tokens


def shorten(text: str, limit: int = 130) -> str:
    text = re.sub(r"\s+", " ", text).strip().rstrip(".")
    return text if len(text) <= limit else text[: limit - 1].rsplit(" ", 1)[0] + "…"


def claim(text: str, citations: list[str], assumption: bool = False) -> dict:
    return {"text": text, "citations": citations, "status": "supported" if citations else "assumption" if assumption else "unsupported"}


NUMBER = re.compile(r"(?<![\w.,-])\d[\d,]*(?:\.\d+)?(?![\w])")


def numbers(text: str) -> set[str]:
    return {n.replace(",", "") for n in NUMBER.findall(text)}


def verify(text: str, wanted: object, evidence: dict[str, dict], assumption: bool = False, known: str = "") -> dict:
    """Keep only citations that exist, then check the claim against what it cites.

    A claim is marked weak when it shares no wording with its evidence, or states a number that is
    neither in the cited feedback nor in the facts the writer was given (known).
    """
    refs = [str(r).strip().strip("[]") for r in wanted] if isinstance(wanted, list) else []
    ids = [evidence[r]["id"] for r in dict.fromkeys(refs) if r in evidence]
    out = claim(text, ids, assumption)
    if ids:
        cited = set().union(*(tokens(evidence[r]["text"]) for r in refs if r in evidence))
        words = set(tokens(text))
        said = numbers(" ".join(evidence[r]["text"] for r in refs if r in evidence) + " " + known)
        if (words and cited and not words & cited) or numbers(text) - said:
            out["status"] = "weak"
    return out
