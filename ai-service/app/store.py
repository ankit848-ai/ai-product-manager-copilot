"""PostgreSQL report tables, through SQLAlchemy.

The backend sends a masked snapshot of a workspace after its data changes. Reports are then plain SQL over structured tables.
"""

from __future__ import annotations

import os
from datetime import date, datetime, timezone
from functools import lru_cache

import pandas as pd
from pydantic import BaseModel
from sqlalchemy import JSON, Date, DateTime, Float, ForeignKey, String, create_engine, delete, func, insert, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column


class StoreError(RuntimeError):
    pass


class Base(DeclarativeBase):
    pass


class Workspace(Base):
    __tablename__ = "workspaces"
    id: Mapped[str] = mapped_column(String(24), primary_key=True)
    name: Mapped[str]
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


def _owner():
    return mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), index=True)


class Feedback(Base):
    __tablename__ = "feedback"
    id: Mapped[str] = mapped_column(String(24), primary_key=True)
    workspace_id: Mapped[str] = _owner()
    ref: Mapped[str]
    text: Mapped[str]
    source: Mapped[str | None]
    customer_id: Mapped[str | None]
    category: Mapped[str]
    sentiment: Mapped[str]
    rating: Mapped[float | None]
    day: Mapped[date | None] = mapped_column(Date)


class Theme(Base):
    __tablename__ = "themes"
    id: Mapped[str] = mapped_column(String(24), primary_key=True)
    workspace_id: Mapped[str] = _owner()
    kind: Mapped[str]
    name: Mapped[str]
    mentions: Mapped[int]
    customers: Mapped[int | None]
    negative: Mapped[int]
    neutral: Mapped[int]
    positive: Mapped[int]
    trend: Mapped[str | None]


class Priority(Base):
    __tablename__ = "priorities"
    item_id: Mapped[str] = mapped_column(String(24), primary_key=True)
    workspace_id: Mapped[str] = _owner()
    name: Mapped[str]
    kind: Mapped[str]
    framework: Mapped[str]
    score: Mapped[float] = mapped_column(Float)
    reach: Mapped[float]
    impact: Mapped[float]
    confidence: Mapped[float]
    effort: Mapped[float]
    decision: Mapped[str]
    reasoning: Mapped[str]


class Prd(Base):
    __tablename__ = "prds"
    id: Mapped[str] = mapped_column(String(24), primary_key=True)
    workspace_id: Mapped[str] = _owner()
    title: Mapped[str]
    status: Mapped[str]
    version: Mapped[int]


class Metric(Base):
    __tablename__ = "metrics"
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[str] = _owner()
    data: Mapped[dict] = mapped_column(JSON)


class Snapshot(BaseModel):
    name: str
    feedback: list[dict] = []
    themes: list[dict] = []
    priorities: list[dict] = []
    prds: list[dict] = []
    metrics: list[dict] = []


@lru_cache(maxsize=1)
def engine():
    url = os.getenv("POSTGRES_URL", "").strip() or "postgresql://prism:prism-local@127.0.0.1:5433/prism"
    made = create_engine(url.replace("postgres://", "postgresql://", 1).replace("postgresql://", "postgresql+psycopg://", 1), pool_pre_ping=True, connect_args={"connect_timeout": 4})
    try:
        Base.metadata.create_all(made)
    except SQLAlchemyError as exc:
        raise StoreError("PostgreSQL can't be reached. Check POSTGRES_URL in .env, or start it with npm run dev.") from exc
    return made


def ready() -> bool:
    try:
        with engine().connect() as c:
            return c.execute(text("select 1")).scalar() == 1
    except (SQLAlchemyError, StoreError):
        return False


def save(workspace: str, s: Snapshot) -> dict:
    """Replace one workspace's rows in a single transaction, so a report never shows half an update."""
    now = datetime.now(timezone.utc)
    rows = lambda items: [{**i, "workspace_id": workspace} for i in items]
    for f in s.feedback:
        f["day"] = date.fromisoformat(f["day"][:10]) if f.get("day") else None
        f["text"] = f["text"].replace("\x00", "")
    try:
        with Session(engine()) as db, db.begin():
            db.execute(delete(Workspace).where(Workspace.id == workspace))
            db.add(Workspace(id=workspace, name=s.name, synced_at=now))
            db.flush()
            for table, items in ((Feedback, s.feedback), (Theme, s.themes), (Priority, s.priorities), (Prd, s.prds), (Metric, [{"data": m} for m in s.metrics])):
                if items:
                    db.execute(insert(table), rows(items))
    except SQLAlchemyError as exc:
        raise StoreError(f"The report could not be saved ({type(exc).__name__}).") from exc
    return {"syncedAt": now.isoformat(), "feedback": len(s.feedback)}


def report(workspace: str) -> dict:
    try:
        with Session(engine()) as db:
            ws = db.get(Workspace, workspace)
            if ws is None:
                raise StoreError("There is no report for this workspace yet.")
            mine = Feedback.workspace_id == workspace
            total, customers, rating = db.execute(select(func.count(), func.count(Feedback.customer_id.distinct()), func.avg(Feedback.rating)).where(mine)).one()
            cube = pd.DataFrame(db.execute(select(func.date_trunc("week", Feedback.day).label("week"), Feedback.source, Feedback.category, Feedback.sentiment, func.count().label("items"))
                                           .where(mine).group_by("week", Feedback.source, Feedback.category, Feedback.sentiment)).all(), columns=["week", "source", "category", "sentiment", "items"])
            cube["week"] = cube["week"].map(lambda w: w.date().isoformat() if pd.notna(w) else None)
            table = lambda t, order: [{c.key: getattr(r, c.key) for c in t.__table__.columns if c.key != "workspace_id"} for r in db.scalars(select(t).where(t.workspace_id == workspace).order_by(order))]
            return {"name": ws.name, "syncedAt": ws.synced_at.isoformat(), "total": total, "customers": customers or None, "rating": round(float(rating), 2) if rating else None,
                    "cube": cube.astype(object).where(cube.notna(), None).to_dict("records"), "themes": table(Theme, Theme.mentions.desc()), "priorities": table(Priority, Priority.score.desc()),
                    "prds": table(Prd, Prd.title), "metrics": [m["data"] for m in table(Metric, Metric.id)]}
    except SQLAlchemyError as exc:
        raise StoreError(f"The report could not be read ({type(exc).__name__}).") from exc
