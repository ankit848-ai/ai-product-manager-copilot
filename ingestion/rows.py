"""Helpers shared by the loaders."""

from __future__ import annotations

import re

import pandas as pd

BULLET = re.compile(r"^\s*(?:[-*•▪◦]|\d{1,3}[.)])\s+")
SPEAKER = re.compile(r"^\s*([A-Z][\w.'-]*(?: [\w.'-]+){0,3})\s*:\s+(?=\S)")
ENDS = re.compile(r"[.!?…]['\")\]”’]*$")


class LoadError(ValueError):
    pass


def records(frame: pd.DataFrame, keep_empty_columns: bool = False) -> list[dict[str, str]]:
    frame = frame.dropna(how="all")
    if not keep_empty_columns:
        frame = frame.dropna(axis=1, how="all")
    frame.columns = [str(c).strip() or f"column {n}" for n, c in enumerate(frame.columns, 1)]
    return frame.astype(object).where(frame.notna(), "").astype(str).to_dict("records")


def split_notes(text: str) -> list[dict[str, str]]:
    """One row per note. Lines that a PDF wrapped are joined again, and speaker names are dropped because they identify people."""
    notes: list[str] = []
    joined = False  # whether the last note may still continue on the next line
    for line in text.splitlines():
        if not line.strip():
            joined = False
            continue
        starts = BULLET.match(line) or SPEAKER.match(line)
        if notes and joined and not starts:
            notes[-1] += " " + line.strip()
        else:
            notes.append(BULLET.sub("", line).strip())
        joined = not ENDS.search(line.strip())
    if len(notes) >= 3 and sum(bool(SPEAKER.match(n)) for n in notes) >= 0.6 * len(notes):
        notes = [SPEAKER.sub("", n) for n in notes]
    return [{"text": n} for n in notes if n]


def decode(data: bytes) -> str:
    """Most files are UTF-8. Older Excel exports on Windows use cp1252."""
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("cp1252", errors="replace")
