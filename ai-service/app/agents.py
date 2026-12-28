"""LangGraph workflows for import and analysis.

Import:    clean -> sentiment agent -> feedback analysis agent
Analysis:  embed -> theme agent + feature aggregation agent (in parallel) -> prioritization agent -> human review in the app
The PRD and chat workflows are in documents.py and chat.py.
"""

from __future__ import annotations

import logging
import re
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from . import cleaning, sentiment, text, themes, vectors

log = logging.getLogger(__name__)


class ImportState(TypedDict, total=False):
    items: list[dict]
    frame: Any


def _clean(state: ImportState) -> dict:
    return {"frame": cleaning.clean(state["items"])}


def sentiment_agent(state: ImportState) -> dict:
    df = state["frame"].copy()
    moods = [sentiment.analyse(t, None if r != r else r) for t, r in zip(df["rawText"], df["rating"])]
    for key in ("sentiment", "sentimentScore", "needsReview"):
        df[key] = [m[key] for m in moods]
    return {"frame": df}


def feedback_agent(state: ImportState) -> dict:
    df = state["frame"].copy()
    df["category"] = [text.categorise(t, m, d if isinstance(d, str) else None) for t, m, d in zip(df["rawText"], df["sentiment"], df["type"])]
    return {"frame": df}


importing = StateGraph(ImportState)
importing.add_node("clean", _clean)
importing.add_node("sentiment_agent", sentiment_agent)
importing.add_node("feedback_agent", feedback_agent)
importing.add_edge(START, "clean")
importing.add_edge("clean", "sentiment_agent")
importing.add_edge("sentiment_agent", "feedback_agent")
importing.add_edge("feedback_agent", END)
import_graph = importing.compile()
FIELDS = ["rawText", "cleanText", "piiMasked", "language", "reject", "fingerprint", "signature", "sentiment", "sentimentScore", "needsReview", "category"]


def process(items: list[dict]) -> list[dict]:
    if not items:
        return []
    df = import_graph.invoke({"items": items})["frame"][FIELDS].astype(object)
    df["reject"] = [r if isinstance(r, str) else None for r in df["reject"]]
    return [{k: None if isinstance(v, float) and v != v else v for k, v in row.items()} for row in df.to_dict("records")]


class AnalysisState(TypedDict, total=False):
    workspace: str
    items: list[dict]
    locked: list[dict]
    vectors: Any
    embedder: str
    themes: dict
    requests: dict
    severity: dict


def _embed(state: AnalysisState) -> dict:
    try:
        found, name = vectors.index(state["workspace"], state["items"])
        return {"vectors": found, "embedder": name}
    except Exception as exc:  # themes still work without embeddings
        log.warning("Analysis continues without embeddings: %s", exc)
        return {"vectors": None, "embedder": ""}


def _group(state: AnalysisState, categories: tuple[str, ...], kind: str) -> dict:
    rows = [n for n, i in enumerate(state["items"]) if i["category"] in categories]
    v = state.get("vectors")
    return themes.extract([state["items"][n] for n in rows], kind, v[rows] if v is not None and rows else None, state["embedder"])


def theme_agent(state: AnalysisState) -> dict:
    """Finds recurring problems. Praise is left out."""
    return {"themes": _group(state, ("Bug", "Complaint", "Question"), "pain_point")}


def feature_agent(state: AnalysisState) -> dict:
    """Joins differently worded requests for the same thing."""
    return {"requests": _group(state, ("Feature Request",), "feature_request")}


SEVERE = re.compile(r"\b(?:charged?|billed|refund\w*|overcharg\w*|double.charg\w*|(?:lost|lose|losing|deleted|wiped|disappear\w*)|data loss|locked out|log(?:ged|s)? (?:me )?out|(?:can'?t|cannot|unable to|won'?t let me) (?:log|sign|cancel|pay|open)\w*|crash\w*|scam|fraud)\b", re.I)


def severity_of(texts: list[str]) -> dict:
    hits = sum(bool(SEVERE.search(t)) for t in texts)
    share = hits / max(1, len(texts))
    level = "high" if share >= 0.4 and hits >= 3 else "medium" if share >= 0.15 else "low"
    return {"level": level, "share": round(share, 3), "note": f"{hits} of {len(texts)} mention crashes, lost work, sign-in or money problems."}


def prioritization_agent(state: AnalysisState) -> dict:
    """Judges how serious each group is. The backend turns this into visible scoring inputs, and the PM can change them."""
    texts = {i["id"]: i["text"] for i in state["items"]}
    rate = lambda ids: severity_of([texts[i] for i in ids if i in texts])
    for part in (state["themes"], state["requests"]):
        for g in part["groups"]:
            g["severity"] = rate(g["feedbackIds"])
    return {"themes": state["themes"], "requests": state["requests"], "severity": {g["id"]: rate(g["feedbackIds"]) for g in state.get("locked", [])}}


analysing = StateGraph(AnalysisState)
for name, node in (("embed", _embed), ("theme_agent", theme_agent), ("feature_agent", feature_agent), ("prioritization_agent", prioritization_agent)):
    analysing.add_node(name, node)
analysing.add_edge(START, "embed")
analysing.add_edge("embed", "theme_agent")
analysing.add_edge("embed", "feature_agent")
analysing.add_edge(["theme_agent", "feature_agent"], "prioritization_agent")
analysing.add_edge("prioritization_agent", END)
analysis_graph = analysing.compile()


def analyse(items: list[dict], workspace: str = "", locked: list[dict] | None = None) -> dict:
    out = analysis_graph.invoke({"items": items, "workspace": workspace, "locked": locked or []})
    a, b = out["themes"], out["requests"]
    method = a["method"] if a["groups"] or not b["groups"] else b["method"]
    return {"groups": a["groups"] + b["groups"], "ungrouped": a["ungrouped"] + b["ungrouped"], "method": method, "llmError": a["llmError"] or b["llmError"],
            "embeddingModel": out["embedder"] or None, "severity": out["severity"]}
