"""AI service. Only the Express backend calls it. It stores nothing: inputs come in, results go back."""

from __future__ import annotations

import hmac
import os
import re
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

from . import chat, documents, llm, sentiment, text, themes  # noqa: E402


def guard(x_service_token: str = Header(default="")) -> None:
    if not hmac.compare_digest(x_service_token.encode(), os.getenv("AI_SERVICE_TOKEN", "local-dev-token").encode()):
        raise HTTPException(401, "This service only accepts calls from the backend.")


app = FastAPI(title="PM Copilot AI service", dependencies=[Depends(guard)])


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


class PrdIn(BaseModel):
    opportunity: dict
    evidence: list[Item] = Field(min_length=1)
    analytics: list[dict] = []
    instructions: str = Field(default="", max_length=1000)


class ChatIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    items: list[Item]
    themes: list[dict] = []
    priorities: list[dict] = []
    window: str = "in this workspace"


@app.get("/health")
def health() -> dict:
    return {"ok": True, "llm": llm.configured(), "model": llm.model() if llm.configured() else None, "sentimentModel": sentiment.SCORE}


@app.post("/process")
def process(body: ProcessIn) -> list[dict]:
    """Mask, clean, flag and label raw items. The unmasked text is never returned."""
    out = []
    for item in body.items:
        masked, count = text.mask_pii(text.fix_encoding(item.text))
        clean = text.normalise(masked)
        mood = sentiment.analyse(masked, item.rating)
        out.append({
            "rawText": masked, "cleanText": clean, "piiMasked": count, "language": text.language(masked), "reject": text.reject_reason(masked),
            "fingerprint": text.fingerprint(masked), "signature": sorted(set(re.findall(r"\w+", clean))), **mood,
            "category": text.categorise(masked, mood["sentiment"], item.type),
        })
    return out


@app.post("/analyse")
def analyse(body: AnalyseIn) -> dict:
    """Praise is left out of pain points. Feature requests are grouped separately."""
    rows = [i.model_dump() for i in body.items]
    requests = [r for r in rows if r["category"] == "Feature Request"]
    pains = [r for r in rows if r["category"] in ("Bug", "Complaint", "Question")]
    a, b = themes.extract(pains, "pain_point"), themes.extract(requests, "feature_request")
    return {"groups": a["groups"] + b["groups"], "ungrouped": a["ungrouped"] + b["ungrouped"], "method": a["method"], "llmError": a["llmError"] or b["llmError"]}


@app.post("/prd")
def prd(body: PrdIn) -> dict:
    return documents.generate(body.opportunity, [e.model_dump() for e in body.evidence], body.analytics, body.instructions)


@app.post("/chat")
def ask(body: ChatIn) -> dict:
    return chat.answer(body.question, [i.model_dump() for i in body.items], body.themes, body.priorities, body.window)
