"""Splits long comments, because an embedding model only reads the first part of a long text."""

from __future__ import annotations

import re


def chunks(text: str, words: int = 90) -> list[str]:
    """Whole sentences up to the word limit. A single longer sentence is cut."""
    parts: list[list[str]] = [[]]
    for sentence in re.split(r"(?<=[.!?])\s+|\n+", text):
        tokens = sentence.split()
        while tokens:
            room = words - len(parts[-1])
            if len(tokens) > room and parts[-1]:
                parts.append([])
                room = words
            parts[-1] += tokens[:room]
            tokens = tokens[room:]
    return [" ".join(p) for p in parts if p] or [text]
