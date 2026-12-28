"""Themes, feature requests and the report snapshot."""

from __future__ import annotations

from pydantic import BaseModel

from backend.workspace import OPTIONAL_WORKSPACE

from .feedback_schema import Item


class AnalyseIn(BaseModel):
    items: list[Item]
    workspaceId: str = OPTIONAL_WORKSPACE
    locked: list[dict] = []


class Snapshot(BaseModel):
    name: str
    feedback: list[dict] = []
    themes: list[dict] = []
    priorities: list[dict] = []
    prds: list[dict] = []
    roadmap: list[dict] = []
    metrics: list[dict] = []
