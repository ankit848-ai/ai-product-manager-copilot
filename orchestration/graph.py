"""The LangGraph workflows. Every step is timed.

Import:    clean -> sentiment -> type of feedback
Analysis:  embed -> themes + feature requests (in parallel) -> severity -> human review in the app
PRD:       human review gate -> gather evidence -> write -> check citations, or write offline
Chat:      find feedback -> count facts -> write the answer -> check citations
Roadmap:   order by decision, score and effort -> the PM moves items in the app
Summary:   write -> check citations and numbers, or write offline
"""

from __future__ import annotations

from langgraph.graph import END, START, StateGraph

from agents import llm

from . import nodes
from .state import AnalysisState, ChatState, ImportState, PrdState, RoadmapState, SummaryState
from .trace import traced


def _graph(state, *steps):
    g = StateGraph(state)
    for step in steps:
        g.add_node(step.__name__, traced(step))
    g.add_edge(START, steps[0].__name__)
    return g


def _import():
    g = _graph(ImportState, nodes.clean, nodes.label_sentiment, nodes.label_type)
    g.add_edge("clean", "label_sentiment")
    g.add_edge("label_sentiment", "label_type")
    g.add_edge("label_type", END)
    return g.compile()


def _analysis():
    g = _graph(AnalysisState, nodes.embed, nodes.find_themes, nodes.join_requests, nodes.rate_severity)
    g.add_edge("embed", "find_themes")
    g.add_edge("embed", "join_requests")
    g.add_edge(["find_themes", "join_requests"], "rate_severity")
    g.add_edge("rate_severity", END)
    return g.compile()


def _prd():
    g = _graph(PrdState, nodes.review_gate, nodes.gather_evidence, nodes.write_prd, nodes.check_prd, nodes.offline_writer)
    g.add_conditional_edges("review_gate", lambda s: END if s.get("result") else "gather_evidence", ["gather_evidence", END])
    g.add_conditional_edges("gather_evidence", lambda _s: "write_prd" if llm.configured() else "offline_writer", ["write_prd", "offline_writer"])
    g.add_conditional_edges("write_prd", lambda s: "check_prd" if s.get("raw") else "offline_writer", ["check_prd", "offline_writer"])
    g.add_edge("check_prd", END)
    g.add_edge("offline_writer", END)
    return g.compile()


def _chat():
    g = _graph(ChatState, nodes.find_feedback, nodes.count_facts, nodes.write_answer, nodes.check_answer)
    g.add_edge("find_feedback", "count_facts")
    g.add_conditional_edges("count_facts", lambda s: END if s.get("result") else "write_answer" if llm.configured() else "check_answer", ["write_answer", "check_answer", END])
    g.add_conditional_edges("write_answer", lambda s: END if s.get("result") else "check_answer", ["check_answer", END])
    g.add_edge("check_answer", END)
    return g.compile()


def _roadmap():
    g = _graph(RoadmapState, nodes.plan_roadmap)
    g.add_edge("plan_roadmap", END)
    return g.compile()


def _summary():
    g = StateGraph(SummaryState)
    for step in (nodes.draft_summary, nodes.check_summary, nodes.offline_summary):
        g.add_node(step.__name__, traced(step))
    g.add_conditional_edges(START, lambda _s: "draft_summary" if llm.configured() else "offline_summary", ["draft_summary", "offline_summary"])
    g.add_conditional_edges("draft_summary", lambda s: "check_summary" if s.get("raw") else "offline_summary", ["check_summary", "offline_summary"])
    g.add_edge("check_summary", END)
    g.add_edge("offline_summary", END)
    return g.compile()


import_graph, analysis_graph, prd_graph, chat_graph, roadmap_graph, summary_graph = _import(), _analysis(), _prd(), _chat(), _roadmap(), _summary()
FIELDS = ["rawText", "cleanText", "piiMasked", "language", "reject", "fingerprint", "signature", "sentiment", "sentimentScore", "needsReview", "category"]


def process(items: list[dict]) -> list[dict]:
    if not items:
        return []
    df = import_graph.invoke({"items": items})["frame"][FIELDS].astype(object)
    df["reject"] = [r if isinstance(r, str) else None for r in df["reject"]]
    return [{k: None if isinstance(v, float) and v != v else v for k, v in row.items()} for row in df.to_dict("records")]


def analyse(items: list[dict], workspace: str = "", locked: list[dict] | None = None) -> dict:
    out = analysis_graph.invoke({"items": items, "workspace": workspace, "locked": locked or []})
    a, b = out["themes"], out["requests"]
    method = a["method"] if a["groups"] or not b["groups"] else b["method"]
    return {"groups": a["groups"] + b["groups"], "ungrouped": a["ungrouped"] + b["ungrouped"], "method": method, "llmError": a["llmError"] or b["llmError"],
            "embeddingModel": out["embedder"] or None, "severity": out["severity"]}


def write_prd(opportunity: dict, evidence: list[dict], analytics: list[dict], instructions: str = "", workspace: str = "", decision: str = "Undecided") -> dict:
    return prd_graph.invoke({"opportunity": opportunity, "evidence": evidence, "analytics": analytics, "instructions": instructions, "workspace": workspace, "decision": decision})["result"]


def answer(question: str, items: list[dict], theme_rows: list[dict], priorities: list[dict], window: str, workspace: str = "") -> dict:
    return chat_graph.invoke({"question": question, "items": items, "themes": theme_rows, "priorities": priorities, "window": window, "workspace": workspace})["result"]


def plan_roadmap(items: list[dict], team: float = 2) -> list[dict]:
    return roadmap_graph.invoke({"items": items, "team": team})["result"]


def write_summary(facts: dict, evidence: list[dict]) -> dict:
    return summary_graph.invoke({"facts": facts, "evidence": evidence})["result"]
