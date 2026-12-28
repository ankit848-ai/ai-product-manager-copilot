"""PDF files with selectable text, read with PyPDF."""

from __future__ import annotations

import io

from pypdf import PdfReader

from .rows import LoadError, split_notes


def load(data: bytes) -> list[dict[str, str]]:
    reader = PdfReader(io.BytesIO(data))
    if reader.is_encrypted and not reader.decrypt(""):
        raise LoadError("The PDF is password protected.")
    text = "\n".join(page.extract_text() or "" for page in reader.pages[:300])
    if not text.strip():
        raise LoadError("The PDF has no readable text. Scanned pages need to be typed or converted first.")
    return split_notes(text)
