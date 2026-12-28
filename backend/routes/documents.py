"""PRDs and chat answers."""

from __future__ import annotations

from fastapi import APIRouter

from orchestration import graph
from schemas.prd_schema import ChatIn, PrdIn

router = APIRouter()


@router.post("/prd")
def prd(body: PrdIn) -> dict:
    return graph.write_prd(body.opportunity, [e.model_dump() for e in body.evidence], body.analytics, body.instructions, body.workspaceId, body.decision)


@router.post("/chat")
def ask(body: ChatIn) -> dict:
    return graph.answer(body.question, [i.model_dump() for i in body.items], body.themes, body.priorities, body.window, body.workspaceId)
