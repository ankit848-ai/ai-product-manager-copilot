"""JSON and plain text files."""

from __future__ import annotations

import json

from .rows import BULLET, LoadError, decode


def _flat(value: object) -> str:
    return "" if value is None else json.dumps(value, ensure_ascii=False) if isinstance(value, (dict, list, bool)) else str(value)


def load_json(data: bytes) -> list[dict[str, str]]:
    try:
        value = json.loads(decode(data))
    except ValueError as exc:
        raise LoadError("The file is not valid JSON.") from exc
    if isinstance(value, dict):  # such as {"items": [...]}
        value = next((v for v in value.values() if isinstance(v, list)), None)
    if not isinstance(value, list):
        raise LoadError("The JSON needs a list of feedback items.")
    return [{str(k): _flat(v) for k, v in item.items()} if isinstance(item, dict) else {"text": _flat(item)} for item in value]


def load_text(data: bytes) -> list[dict[str, str]]:
    """One row per line."""
    lines = (BULLET.sub("", line).strip() for line in decode(data).splitlines())
    return [{"text": line} for line in lines if line]
