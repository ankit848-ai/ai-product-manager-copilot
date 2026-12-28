"""What each LangGraph workflow passes between its steps."""

from __future__ import annotations

from typing import Any, TypedDict


class ImportState(TypedDict, total=False):
    items: list[dict]
    frame: Any


class AnalysisState(TypedDict, total=False):
    workspace: str
    items: list[dict]
    locked: list[dict]
    vectors: Any
    embedder: str
    themes: dict
    requests: dict
    severity: dict


class PrdState(TypedDict, total=False):
    opportunity: dict
    evidence: list[dict]
    analytics: list[dict]
    instructions: str
    workspace: str
    decision: str
    raw: dict
    result: dict
    error: str | None


class RoadmapState(TypedDict, total=False):
    items: list[dict]
    team: float
    result: list[dict]


class SummaryState(TypedDict, total=False):
    facts: dict
    evidence: list[dict]
    raw: dict
    result: dict
    error: str | None


class ChatState(TypedDict, total=False):
    question: str
    items: list[dict]
    themes: list[dict]
    priorities: list[dict]
    window: str
    workspace: str
    by_id: dict
    topic: set
    found: list[dict]
    close: list[dict]
    segments: list[dict]
    draft: list[dict]
    result: dict
    error: str | None
