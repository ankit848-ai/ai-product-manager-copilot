"""Reading files, cleaning, embedding and searching feedback."""

from __future__ import annotations

import base64
import binascii

from fastapi import APIRouter, HTTPException

import ingestion
from orchestration import graph
from rag import retrieval, vector_store
from schemas.feedback_schema import ExtractIn, IndexIn, ProcessIn

router = APIRouter()


@router.post("/extract")
def extract(body: ExtractIn) -> list[dict]:
    """Rows from an uploaded file."""
    try:
        return ingestion.load(body.kind, base64.b64decode(body.data, validate=True))
    except (ingestion.LoadError, binascii.Error) as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/process")
def process(body: ProcessIn) -> list[dict]:
    """Mask, clean, flag and label raw items. The unmasked text is never returned."""
    return graph.process([i.model_dump() for i in body.items])


@router.post("/index")
def index(body: IndexIn) -> dict:
    """Embeds one part of a workspace's feedback into ChromaDB."""
    try:
        return {"ok": True, "model": vector_store.index(body.workspaceId, [i.model_dump() for i in body.items], body.total)[1]}
    except RuntimeError:
        return {"ok": False, "model": None}


@router.get("/search/{workspace}")
def search(workspace: str, q: str, k: int = 20) -> list[dict]:
    return [{"id": i, "score": round(s, 3)} for i, s in retrieval.search(workspace, q[:500], min(max(k, 1), 100)) if s >= retrieval.CLOSE]
