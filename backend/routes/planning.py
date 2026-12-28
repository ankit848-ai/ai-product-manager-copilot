"""The roadmap proposal and the executive summary."""

from __future__ import annotations

from fastapi import APIRouter

from orchestration import graph
from schemas.roadmap_schema import RoadmapIn, SummaryIn

router = APIRouter()


@router.post("/roadmap")
def roadmap(body: RoadmapIn) -> list[dict]:
    return graph.plan_roadmap([i.model_dump() for i in body.items], body.team)


@router.post("/summary")
def summary(body: SummaryIn) -> dict:
    return graph.write_summary(body.facts.model_dump(), [e.model_dump() for e in body.evidence])
