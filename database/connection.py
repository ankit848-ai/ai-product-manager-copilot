"""The PostgreSQL connection."""

from __future__ import annotations

import os
from functools import lru_cache

from sqlalchemy import create_engine, text
from sqlalchemy.exc import SQLAlchemyError

from .models import Base


class StoreError(RuntimeError):
    pass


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
