"""CSV files, read with Pandas."""

from __future__ import annotations

import csv
import io

import pandas as pd

from .rows import LoadError, decode, records


def load(data: bytes) -> list[dict[str, str]]:
    text = decode(data)
    header = next(csv.reader(io.StringIO(text)), [])
    if not header:
        return []
    try:
        # Rows with too many cells keep the ones that have a column. Short rows are filled with blanks.
        frame = pd.read_csv(io.StringIO(text), dtype=str, keep_default_na=False, na_values=[""], engine="python", index_col=False, on_bad_lines=lambda row: row[: len(header)])
    except (pd.errors.ParserError, csv.Error) as exc:
        raise LoadError(f"The CSV could not be read: {exc}") from exc
    frame.columns = [h if h.strip() else f"column {n}" for n, h in enumerate(header, 1)] if len(set(header)) == len(header) else frame.columns
    return records(frame, keep_empty_columns=True)
