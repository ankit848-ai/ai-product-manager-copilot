"""The PM's decision, and how serious a group is."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

Decision = Literal["Undecided", "Approved", "Rejected"]


class Severity(BaseModel):
    level: Literal["low", "medium", "high"]
    share: float
    note: str
