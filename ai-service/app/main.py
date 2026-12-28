"""AI service. Only the Express backend calls it.

MongoDB stays the main record and only the backend writes to it. This service keeps two copies built from masked data,
which can be deleted and rebuilt at any time: embeddings in ChromaDB, and report tables in PostgreSQL.
"""

from __future__ import annotations

import base64
import binascii
import hmac
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

from . import agents, chat, documents, llm, loaders, sentiment, store, vectors  # noqa: E402


def guard(x_service_token: str = Header(default="")) -> None:
    if not hmac.compare_digest(x_service_token.encode(), os.getenv("AI_SERVICE_TOKEN", "local-dev-token").encode()):
        raise HTTPException(401, "This service only accepts calls from the backend.")


app = FastAPI(title="PM Copilot AI service", dependencies=[Depends(guard)])


WORKSPACE = Field(default="", pattern=r"^[a-f0-9]{24}$|^$")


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


class AnalyseIn(BaseModel):
    items: list[Item]
    workspaceId: str = WORKSPACE
    locked: list[dict] = []


class IndexIn(BaseModel):
    workspaceId: str = Field(pattern=r"^[a-f0-9]{24}$")
    total: int = Field(ge=1)
    items: list[Item] = Field(max_length=2000)


class PrdIn(BaseModel):
    opportunity: dict
    evidence: list[Item] = Field(min_length=1)
    analytics: list[dict] = []
    instructions: str = Field(default="", max_length=1000)
    workspaceId: str = WORKSPACE
    decision: str = "Undecided"


class ChatIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    items: list[Item]
    themes: list[dict] = []
    priorities: list[dict] = []
    window: str = "in this workspace"
    workspaceId: str = WORKSPACE


@app.get("/health")
def health() -> dict:
    return {"ok": True, "llm": llm.configured(), "model": llm.model() if llm.configured() else None, "sentimentModel": sentiment.SCORE, "reports": store.ready()}


@app.post("/extract")
def extract(body: ExtractIn) -> list[dict]:
    """Rows from an Excel, PDF or Word file."""
    try:
        return loaders.load(body.kind, base64.b64decode(body.data, validate=True))
    except (loaders.LoadError, binascii.Error) as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/process")
def process(body: ProcessIn) -> list[dict]:
    """Mask, clean, flag and label raw items. The unmasked text is never returned."""
    return agents.process([i.model_dump() for i in body.items])


@app.post("/index")
def index(body: IndexIn) -> dict:
    """Embeds one part of a workspace's feedback into ChromaDB."""
    try:
        return {"ok": True, "model": vectors.index(body.workspaceId, [i.model_dump() for i in body.items], body.total)[1]}
    except RuntimeError:
        return {"ok": False, "model": None}


@app.post("/analyse")
def analyse(body: AnalyseIn) -> dict:
    return agents.analyse([i.model_dump() for i in body.items], body.workspaceId, body.locked)


@app.post("/prd")
def prd(body: PrdIn) -> dict:
    return documents.generate(body.opportunity, [e.model_dump() for e in body.evidence], body.analytics, body.instructions, body.workspaceId, body.decision)


@app.post("/chat")
def ask(body: ChatIn) -> dict:
    return chat.answer(body.question, [i.model_dump() for i in body.items], body.themes, body.priorities, body.window, body.workspaceId)


@app.get("/search/{workspace}")
def search(workspace: str, q: str, k: int = 20) -> list[dict]:
    return [{"id": i, "score": round(s, 3)} for i, s in vectors.search(workspace, q[:500], min(max(k, 1), 100)) if s >= chat.CLOSE]


@app.put("/report/{workspace}")
def save_report(workspace: str, body: store.Snapshot) -> dict:
    try:
        return store.save(workspace, body)
    except store.StoreError as exc:
        raise HTTPException(503, str(exc)) from exc


@app.get("/report/{workspace}")
def report(workspace: str) -> dict:
    try:
        return store.report(workspace)
    except store.StoreError as exc:
        raise HTTPException(503, str(exc)) from exc
