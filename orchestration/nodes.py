"""The steps of each workflow. Every step takes the state and returns what it changed."""

from __future__ import annotations

import json
import logging

from agents import conversation_agent, feature_agent, feedback_agent, llm, prd_agent, prioritization_agent, roadmap_agent, sentiment_agent, summary_agent, theme_agent
from preprocessing import cleaning
from rag import retrieval, vector_store

from .state import AnalysisState, ChatState, ImportState, PrdState, RoadmapState, SummaryState

log = logging.getLogger(__name__)


# ---------- Import ----------
def clean(state: ImportState) -> dict:
    return {"frame": cleaning.clean(state["items"])}


def label_sentiment(state: ImportState) -> dict:
    df = state["frame"].copy()
    moods = [sentiment_agent.analyse(t, None if r != r else r) for t, r in zip(df["rawText"], df["rating"])]
    for key in ("sentiment", "sentimentScore", "needsReview"):
        df[key] = [m[key] for m in moods]
    return {"frame": df}


def label_type(state: ImportState) -> dict:
    df = state["frame"].copy()
    df["category"] = [feedback_agent.categorise(t, m, d if isinstance(d, str) else None) for t, m, d in zip(df["rawText"], df["sentiment"], df["type"])]
    return {"frame": df}


# ---------- Analysis ----------
def embed(state: AnalysisState) -> dict:
    try:
        found, name = vector_store.index(state["workspace"], state["items"])
        return {"vectors": found, "embedder": name}
    except Exception as exc:  # themes still work without embeddings
        log.warning("Analysis continues without embeddings: %s", exc)
        return {"vectors": None, "embedder": ""}


def _part(state: AnalysisState, categories: tuple[str, ...]):
    rows = [n for n, i in enumerate(state["items"]) if i["category"] in categories]
    v = state.get("vectors")
    return [state["items"][n] for n in rows], v[rows] if v is not None and rows else None, state["embedder"]


def find_themes(state: AnalysisState) -> dict:
    """Recurring problems. Praise is left out."""
    items, vectors, embedder = _part(state, ("Bug", "Complaint", "Question"))
    return {"themes": theme_agent.extract(items, "pain_point", vectors, embedder)}


def join_requests(state: AnalysisState) -> dict:
    return {"requests": feature_agent.group(*_part(state, ("Feature Request",)))}


def rate_severity(state: AnalysisState) -> dict:
    """Judges how serious each group is. The backend turns this into visible scoring inputs, and the PM can change them."""
    texts = {i["id"]: i["text"] for i in state["items"]}
    rate = lambda ids: prioritization_agent.severity_of([texts[i] for i in ids if i in texts])
    for part in (state["themes"], state["requests"]):
        for g in part["groups"]:
            g["severity"] = rate(g["feedbackIds"])
    return {"themes": state["themes"], "requests": state["requests"], "severity": {g["id"]: rate(g["feedbackIds"]) for g in state.get("locked", [])}}


# ---------- PRD ----------
def review_gate(state: PrdState) -> dict:
    """The PM's decision comes first. Nothing is written for a rejected item."""
    if state["decision"] == "Rejected":
        return {"result": {"content": None, "mode": "stopped", "llmError": "The Product Manager rejected this item."}}
    return {"error": None}


def gather_evidence(state: PrdState) -> dict:
    """The clearest examples first, then the rest by closeness to the topic and the PM's guidance."""
    evidence = state["evidence"]
    if len(evidence) <= 40:
        return {}
    near = {i: n for n, (i, _s) in enumerate(retrieval.search(state["workspace"], f"{state['opportunity']['name']}. {state['instructions']}", 400))}
    return {"evidence": evidence[:5] + sorted(evidence[5:], key=lambda e: near.get(e["id"], len(near)))}


def write_prd(state: PrdState) -> dict:
    try:
        return {"raw": prd_agent.write(state["opportunity"], state["evidence"], state["analytics"], state["instructions"])}
    except llm.LLMError as exc:
        return {"error": str(exc)}


def check_prd(state: PrdState) -> dict:
    o = state["opportunity"]
    facts = json.dumps([o.get("mentions"), o.get("uniqueCustomers"), o.get("reasoning"), state["analytics"]], ensure_ascii=False)
    return {"result": {"content": prd_agent.checked(state["raw"], {e["ref"]: e for e in state["evidence"]}, o["name"], facts), "mode": "gemini", "llmError": None}}


def offline_writer(state: PrdState) -> dict:
    return {"result": {"content": prd_agent.offline(state["opportunity"], state["evidence"]), "mode": "offline", "llmError": state.get("error")}}


# ---------- Chat ----------
def find_feedback(state: ChatState) -> dict:
    """Keyword matches first, then feedback that means the same in other words."""
    by_id = {i["id"]: i for i in state["items"]}
    topic, found = retrieval.rank(state["question"], state["items"])
    have = {i["id"] for i in found}
    near = retrieval.search(state["workspace"], state["question"], 200) if topic and state["items"] else []
    return {"by_id": by_id, "topic": topic, "found": found, "close": [by_id[i] for i, score in near if score >= retrieval.CLOSE and i in by_id and i not in have][:15], "error": None}


def count_facts(state: ChatState) -> dict:
    return conversation_agent.count_facts(state)


def write_answer(state: ChatState) -> dict:
    return conversation_agent.write(state)


def check_answer(state: ChatState) -> dict:
    return conversation_agent.check(state)


# ---------- Roadmap ----------
def plan_roadmap(state: RoadmapState) -> dict:
    return {"result": roadmap_agent.propose(state["items"], state["team"])}


# ---------- Executive summary ----------
def draft_summary(state: SummaryState) -> dict:
    try:
        return {"raw": summary_agent.write(state["facts"], state["evidence"])}
    except llm.LLMError as exc:
        return {"error": str(exc)}


def check_summary(state: SummaryState) -> dict:
    return {"result": {"content": summary_agent.checked(state["raw"], state["facts"], state["evidence"]), "mode": "gemini", "llmError": None}}


def offline_summary(state: SummaryState) -> dict:
    return {"result": {"content": summary_agent.offline(state["facts"], state["evidence"]), "mode": "offline", "llmError": state.get("error")}}
