"""Roadmap and executive summary requests."""

from __future__ import annotations

from pydantic import BaseModel, Field

from backend.workspace import OPTIONAL_WORKSPACE

from .priority_schema import Decision


class Candidate(BaseModel):
    itemId: str
    name: str
    score: float
    effort: float = Field(gt=0)
    effortSet: bool = False
    decision: Decision = "Undecided"
    mentions: int = 0
    customers: int | None = None
    trend: str | None = None
    severity: str | None = None


class RoadmapIn(BaseModel):
    items: list[Candidate] = Field(max_length=200)
    team: float = Field(default=2, ge=0.5, le=100)
    workspaceId: str = OPTIONAL_WORKSPACE


class Quote(BaseModel):
    id: str
    ref: str
    text: str
    group: str


class SummaryFacts(BaseModel):
    total: int
    customers: int | None = None
    sentiment: dict[str, int]
    themes: list[dict] = []
    requests: list[dict] = []
    priorities: list[dict] = []
    roadmap: list[dict] = []
    warnings: list[str] = []


class SummaryIn(BaseModel):
    facts: SummaryFacts
    evidence: list[Quote] = Field(max_length=60)
    workspaceId: str = OPTIONAL_WORKSPACE
