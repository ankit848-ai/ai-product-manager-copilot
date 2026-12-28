"""Reads Excel, PDF and Word files into rows. CSV, JSON and text files are read by the backend."""

from __future__ import annotations

import io
import re

import pandas as pd
from docx import Document
from pypdf import PdfReader

BULLET = re.compile(r"^\s*(?:[-*•▪◦]|\d{1,3}[.)])\s+")
SPEAKER = re.compile(r"^\s*([A-Z][\w.'-]*(?: [\w.'-]+){0,3})\s*:\s+(?=\S)")
ENDS = re.compile(r"[.!?…]['\")\]”’]*$")


class LoadError(ValueError):
    pass


def records(frame: pd.DataFrame) -> list[dict[str, str]]:
    frame = frame.dropna(how="all").dropna(axis=1, how="all")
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


def _word(data: bytes) -> list[dict[str, str]]:
    doc = Document(io.BytesIO(data))
    for table in doc.tables:  # a table with a header row is treated like a spreadsheet
        rows = [[c.text.strip() for c in r.cells] for r in table.rows]
        if len(rows) > 1 and len(rows[0]) > 1:
            return records(pd.DataFrame(rows[1:], columns=rows[0]).replace("", pd.NA))
    return split_notes("\n\n".join(p.text for p in doc.paragraphs))


def _pdf(data: bytes) -> list[dict[str, str]]:
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted and not reader.decrypt(""):
        raise LoadError("The PDF is password protected.")
    text = "\n".join(page.extract_text() or "" for page in reader.pages[:300])
    if not text.strip():
        raise LoadError("The PDF has no readable text. Scanned pages need to be typed or converted first.")
    return split_notes(text)


def load(kind: str, data: bytes) -> list[dict[str, str]]:
    try:
        if kind == "xlsx":
            return records(pd.read_excel(io.BytesIO(data), dtype=str, engine="openpyxl"))
        if kind == "docx":
            return _word(data)
        if kind == "pdf":
            return _pdf(data)
    except LoadError:
        raise
    except Exception as exc:
        raise LoadError(f"The {kind.upper()} file could not be read. It may be damaged.") from exc
    raise LoadError("Use a CSV, JSON, TXT, Excel, PDF or Word file.")
