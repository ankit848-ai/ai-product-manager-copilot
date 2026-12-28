"""Feature aggregation agent: joins differently worded requests for the same thing and counts them."""

from __future__ import annotations

import numpy as np

from . import theme_agent


def group(items: list[dict], vectors: np.ndarray | None = None, embedder: str = "") -> dict:
    return theme_agent.extract(items, "feature_request", vectors, embedder)
