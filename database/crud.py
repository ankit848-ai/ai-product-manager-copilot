"""Saves and reads report data.

The backend sends a masked snapshot of a workspace after its data changes. Reports are then plain SQL over structured tables.
"""

from __future__ import annotations

from datetime import date, datetime, timezone

import pandas as pd
from sqlalchemy import delete, func, insert, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from schemas.feature_schema import Snapshot

from .connection import StoreError, engine
from .models import Feedback, Metric, Prd, Priority, RoadmapItem, Theme, Workspace


def save(workspace: str, s: Snapshot) -> dict:
    """Replace one workspace's rows in a single transaction, so a report never shows half an update."""
    now = datetime.now(timezone.utc)
    rows = lambda items: [{**i, "workspace_id": workspace} for i in items]
    for f in s.feedback:
        f["day"] = date.fromisoformat(f["day"][:10]) if f.get("day") else None
        f["text"] = f["text"].replace("\x00", "")
    for r in s.roadmap:
        r["start"], r["end"] = date.fromisoformat(r["start"]), date.fromisoformat(r["end"])
    try:
        with Session(engine()) as db, db.begin():
            db.execute(delete(Workspace).where(Workspace.id == workspace))
            db.add(Workspace(id=workspace, name=s.name, synced_at=now))
            db.flush()
            for table, items in ((Feedback, s.feedback), (Theme, s.themes), (Priority, s.priorities), (Prd, s.prds), (RoadmapItem, s.roadmap), (Metric, [{"data": m} for m in s.metrics])):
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
                    "prds": table(Prd, Prd.title), "roadmap": [{**r, "start": r["start"].isoformat(), "end": r["end"].isoformat()} for r in table(RoadmapItem, RoadmapItem.position)], "metrics": [m["data"] for m in table(Metric, Metric.id)]}
    except SQLAlchemyError as exc:
        raise StoreError(f"The report could not be read ({type(exc).__name__}).") from exc
