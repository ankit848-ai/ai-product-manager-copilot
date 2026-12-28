"""PostgreSQL tables, as SQLAlchemy models."""

from __future__ import annotations

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, Float, ForeignKey, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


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


class RoadmapItem(Base):
    __tablename__ = "roadmap_items"
    item_id: Mapped[str] = mapped_column(String(24), primary_key=True)
    workspace_id: Mapped[str] = _owner()
    name: Mapped[str]
    phase: Mapped[str]
    position: Mapped[int]
    start: Mapped[date] = mapped_column(Date)
    end: Mapped[date] = mapped_column(Date)
    decision: Mapped[str]


class Metric(Base):
    __tablename__ = "metrics"
    id: Mapped[int] = mapped_column(primary_key=True)
    workspace_id: Mapped[str] = _owner()
    data: Mapped[dict] = mapped_column(JSON)
