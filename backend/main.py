"""FastAPI AI service. Only the Express server calls it.

MongoDB stays the main record and only the backend writes to it. This service keeps two copies built from masked data,
which can be deleted and rebuilt at any time: embeddings in ChromaDB, and report tables in PostgreSQL.
"""

from __future__ import annotations

from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from agents import llm, sentiment_agent  # noqa: E402
from database import connection  # noqa: E402
from orchestration import trace  # noqa: E402

from .auth import guard  # noqa: E402
from .routes import documents, features, feedback, planning  # noqa: E402

app = FastAPI(title="Prism AI service", dependencies=[Depends(guard)])
for part in (feedback, features, documents, planning):
    app.include_router(part.router)


@app.middleware("http")
async def observe(request, call_next):
    events = trace.begin()
    response = await call_next(request)
    if events:
        response.headers[trace.HEADER] = trace.header(events)
    return response


@app.get("/health")
def health() -> dict:
    return {"ok": True, "llm": llm.configured(), "model": llm.model() if llm.configured() else None, "sentimentModel": sentiment_agent.SCORE, "reports": connection.ready()}
