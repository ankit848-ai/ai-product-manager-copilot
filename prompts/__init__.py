"""Prompt files. Values are filled in where a file says $name."""

from pathlib import Path
from string import Template


def prompt(name: str, **values: object) -> str:
    return Template((Path(__file__).parent / f"{name}.txt").read_text(encoding="utf-8")).substitute(values)
