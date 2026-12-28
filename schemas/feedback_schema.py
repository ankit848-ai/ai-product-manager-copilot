"""Feedback coming in and going out."""

from __future__ import annotations

from pydantic import BaseModel, Field

from backend.workspace import WORKSPACE


class ExtractIn(BaseModel):
    kind: str
    data: str = Field(max_length=22_000_000)


class RawItem(BaseModel):
    text: str = Field(max_length=20_000)
    rating: float | None = None
    customerId: str | None = None
    type: str | None = None


class ProcessIn(BaseModel):
    items: list[RawItem] = Field(max_length=2000)


class Item(BaseModel):
    id: str
    ref: str = ""
    text: str
    sentiment: str = "neutral"
    category: str = "Complaint"
    customerId: str | None = None
    source: str | None = None


class IndexIn(BaseModel):
    workspaceId: str = WORKSPACE
    total: int = Field(ge=1)
    items: list[Item] = Field(max_length=2000)
