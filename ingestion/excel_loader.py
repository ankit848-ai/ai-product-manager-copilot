"""Excel files, read with Pandas."""

from __future__ import annotations

import io

import pandas as pd

from .rows import records


def load(data: bytes) -> list[dict[str, str]]:
    return records(pd.read_excel(io.BytesIO(data), dtype=str, engine="openpyxl"))
