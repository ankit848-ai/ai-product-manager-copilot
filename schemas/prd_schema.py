"""PRD requests and chat questions."""

from __future__ import annotations

from pydantic import BaseModel, Field

from backend.workspace import OPTIONAL_WORKSPACE

from .feedback_schema import Item
from .priority_schema import Decision


class PrdIn(BaseModel):
    opportunity: dict
    evidence: list[Item] = Field(min_length=1)
    analytics: list[dict] = []
    instructions: str = Field(default="", max_length=1000)
    workspaceId: str = OPTIONAL_WORKSPACE
    decision: Decision = "Undecided"


class ChatIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    items: list[Item]
    themes: list[dict] = []
    priorities: list[dict] = []
    window: str = "in this workspace"
    workspaceId: str = OPTIONAL_WORKSPACE
