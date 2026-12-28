"""Word files, read with python-docx."""

from __future__ import annotations

import io

import pandas as pd
from docx import Document

from .rows import records, split_notes


def load(data: bytes) -> list[dict[str, str]]:
    doc = Document(io.BytesIO(data))
    for table in doc.tables:  # a table with a header row is treated like a spreadsheet
        rows = [[c.text.strip() for c in r.cells] for r in table.rows]
        if len(rows) > 1 and len(rows[0]) > 1:
            return records(pd.DataFrame(rows[1:], columns=rows[0]).replace("", pd.NA))
    return split_notes("\n\n".join(p.text for p in doc.paragraphs))
