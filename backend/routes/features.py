"""Themes, feature requests and the PostgreSQL report."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from database import connection, crud
from orchestration import graph
from schemas.feature_schema import AnalyseIn, Snapshot

router = APIRouter()


@router.post("/analyse")
def analyse(body: AnalyseIn) -> dict:
    return graph.analyse([i.model_dump() for i in body.items], body.workspaceId, body.locked)


@router.put("/report/{workspace}")
def save_report(workspace: str, body: Snapshot) -> dict:
    try:
        return crud.save(workspace, body)
    except connection.StoreError as exc:
        raise HTTPException(503, str(exc)) from exc


@router.get("/report/{workspace}")
def report(workspace: str) -> dict:
    try:
        return crud.report(workspace)
    except connection.StoreError as exc:
        raise HTTPException(503, str(exc)) from exc
