"""Reads uploaded files into rows."""

from __future__ import annotations

from . import csv_loader, excel_loader, pdf_loader, text_loader, word_loader
from .rows import LoadError

LOADERS = {"csv": csv_loader.load, "xlsx": excel_loader.load, "pdf": pdf_loader.load, "docx": word_loader.load, "json": text_loader.load_json, "txt": text_loader.load_text, "md": text_loader.load_text}


def load(kind: str, data: bytes) -> list[dict[str, str]]:
    if kind not in LOADERS:
        raise LoadError("Use a CSV, JSON, TXT, Excel, PDF or Word file.")
    try:
        return LOADERS[kind](data)
    except LoadError:
        raise
    except Exception as exc:
        raise LoadError(f"The {kind.upper()} file could not be read. It may be damaged.") from exc
