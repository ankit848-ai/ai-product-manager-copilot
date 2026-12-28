"""Observability: how long each step took, which model ran, the tokens it used and any error.

Events are collected per request and returned to the Express server in a response header, which saves them in MongoDB.
"""

from __future__ import annotations

import functools
import json
import time
from contextlib import contextmanager
from contextvars import ContextVar

HEADER = "x-trace"
_events: ContextVar[list | None] = ContextVar("events", default=None)
_step: ContextVar[str] = ContextVar("step", default="")


def begin() -> list:
    """Threads started while handling the request share this list."""
    events: list = []
    _events.set(events)
    return events


@contextmanager
def record(kind: str, name: str = "", model: str = ""):
    """Times a block. The block can add details, such as tokens, to the event it is given."""
    event: dict = {"kind": kind, "step": name or _step.get(), "model": model, "ok": True}
    began = time.perf_counter()
    try:
        yield event
    except Exception as exc:
        event.update(ok=False, error=(str(exc) or type(exc).__name__)[:200])
        raise
    finally:
        event["ms"] = round((time.perf_counter() - began) * 1000)
        events = _events.get()
        if events is not None and len(events) < 40:
            events.append(event)


def traced(step):
    """Wraps one LangGraph step."""

    @functools.wraps(step)
    def run(state):
        token = _step.set(step.__name__)
        try:
            with record("step", step.__name__):
                return step(state)
        finally:
            _step.reset(token)

    return run


def header(events: list) -> str:
    """One line of ASCII. The oldest steps are dropped if it would be too long for a header."""
    events = list(events)
    while len(text := json.dumps(events, separators=(",", ":"))) > 12_000:
        events.pop(0)
    return text
