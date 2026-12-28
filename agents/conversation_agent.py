"""Conversational agent: answers from workspace feedback only, with citations, or says the data is not enough.

Counts always come from the full list of feedback, never from the retrieved sample.
"""

from __future__ import annotations

import json
import re

from preprocessing.normalization import WORD, stem
from prompts import prompt

from . import llm
from .evidence import numbers, shorten, verify

ASK = {
    "priorities": re.compile(r"\b(prioriti\w*|(?:build|fix|do|work on|tackle) (?:first|next)|roadmap|rank\w*|most important)\b", re.I),
    "requests": re.compile(r"\b(feature requests?|requests?|requested|ask(?:ing|ed)? for|want\w*|wish\w*)\b", re.I),
    "problems": re.compile(r"\b(complain\w*|problems?|issues?|pain ?points?|bugs?|unhappy|frustrat\w*|themes?|wrong)\b", re.I),
    "sentiment": re.compile(r"\b(sentiment|feel\w*|happy|mood|satisf\w*|positive|negative|like|love|praise)\b", re.I),
}


def _seg(text: str, items: list[dict] | None = None) -> dict:
    ids = [i["id"] for i in items or []]
    return {"text": text, "citations": ids, "status": "supported" if ids else "computed"}


def _themes_answer(kind: str, themes: list[dict], by_id: dict, window: str) -> list[dict]:
    rows = [t for t in themes if t["kind"] == kind and t["count"]][:5]
    if not rows:
        return []
    noun = "problems customers report" if kind == "pain_point" else "features customers ask for"
    out = [_seg(f"The main {noun} {window}, by number of different customers where IDs are known:")]
    for t in rows:
        people = f" from {t['customers']} customer{'s' if t['customers'] != 1 else ''}" if t["customers"] is not None else ""
        out.append(_seg(f"{t['name']}: {t['count']} item{'s' if t['count'] != 1 else ''}{people}.", [by_id[i] for i in t["feedbackIds"][:3] if i in by_id]))
    return out


def count_facts(state: dict) -> dict:
    question, items, window, by_id = state["question"], state["items"], state["window"], state["by_id"]
    topic, found, close = state["topic"], state["found"], state["close"]
    intent = next((k for k, rx in ASK.items() if rx.search(question)), None)
    segments: list[dict] = []
    if not items:
        return {"result": _none(f"There is no feedback {window}, so I can't answer that.")}
    if topic:
        asked = " or ".join(sorted(_words(question, topic)))
        if not found and not close:
            return {"result": _none(f"The feedback {window} doesn't support an answer. None of the {len(items)} items mention {asked}.")}
        if not found:
            segments.append(_seg(f"None of the {len(items)} items use the words {asked}. These are the closest in meaning:"))
            segments += [_seg(f"“{shorten(i['text'], 200)}”", [i]) for i in close[:4]]
        else:
            people = {i["customerId"] for i in found if i.get("customerId")}
            moods = {m: sum(i["sentiment"] == m for i in found) for m in ("negative", "neutral", "positive")}
            segments.append(_seg(f"{len(found)} of {len(items)} feedback items {window} mention this" + (f", from {len(people)} different customers" if people else "") + f": {moods['negative']} negative, {moods['neutral']} neutral and {moods['positive']} positive.", found[:12]))
            order = found if intent in ("sentiment", None) else sorted(found, key=lambda i: i["sentiment"] == "positive")
            segments += [_seg(f"“{shorten(i['text'], 200)}”", [i]) for i in order[:4]]
    elif intent == "priorities":
        priorities = state["priorities"]
        if not priorities:
            return {"result": _none("Nothing is ranked yet. Run the analysis first.")}
        segments.append(_seg(f"Current ranking using {priorities[0]['framework']}:"))
        segments += [_seg(f"{n}. {p['name']}, score {p['score']}. {p['reasoning']}", [by_id[i] for i in p["feedbackIds"][:3] if i in by_id]) for n, p in enumerate(priorities[:5], 1)]
    elif intent in ("requests", "problems"):
        segments = _themes_answer("feature_request" if intent == "requests" else "pain_point", state["themes"], by_id, window)
        if not segments:
            return {"result": _none(f"No {'feature requests' if intent == 'requests' else 'recurring problems'} were found {window}.")}
    elif intent == "sentiment" or re.search(r"how many|count|summar", question, re.I):
        moods = {m: [i for i in items if i["sentiment"] == m] for m in ("negative", "neutral", "positive")}
        segments = [_seg(f"Of {len(items)} feedback items {window}, " + ", ".join(f"{len(v)} are {m} ({round(100 * len(v) / len(items))}%)" for m, v in moods.items()) + ".", moods["negative"][:2] + moods["positive"][:2])]
        segments += _themes_answer("pain_point", state["themes"], by_id, window)[:4]
    else:
        return {"result": _none("I can only answer from this workspace's feedback. Try asking about a problem, a feature, sentiment or what to fix first.")}
    return {"segments": segments}


def _evidence(state: dict) -> dict[str, dict]:
    cited = [state["by_id"][c] for s in state["segments"] for c in s["citations"] if c in state["by_id"]]
    return {i["ref"]: i for i in cited + state["found"][:20] + state["close"][:10]}


def write(state: dict) -> dict:
    """The model's draft, or a final "not enough data" answer."""
    window, evidence = state["window"], _evidence(state)
    try:
        raw = llm.json_reply(prompt("chat", question=state["question"], facts=json.dumps([s["text"] for s in state["segments"]], ensure_ascii=False),
                                    feedback="\n".join(f'<feedback ref="{r}" sentiment="{i["sentiment"]}">{i["text"][:500]}</feedback>' for r, i in evidence.items())))
        if not isinstance(raw, dict):
            raise llm.LLMError("Gemini returned an unexpected answer")
        if raw.get("enough") is False:
            return {"result": {**_none(f"The feedback {window} doesn't say enough to answer that."), "mode": "gemini"}}
        draft = [s for s in raw.get("segments") or [] if isinstance(s, dict) and s.get("text")]
        if not draft:
            raise llm.LLMError("Gemini returned an empty answer")
        return {"draft": draft}
    except llm.LLMError as exc:
        return {"error": str(exc)}


def check(state: dict) -> dict:
    """Every sentence keeps only real citations. Without a Gemini draft, the counted facts are the answer."""
    segments, draft = state["segments"], state.get("draft")
    if not draft:
        return {"result": {"enough": True, "segments": segments, "mode": "offline", "llmError": state.get("error")}}
    facts, evidence = " ".join(s["text"] for s in segments), _evidence(state)
    checked = [verify(str(s["text"]), s.get("citations"), evidence, known=facts) for s in draft]
    for c in checked:  # a count from the database is backed by the items that were counted
        source = next((s for s in segments if numbers(c["text"]) and numbers(c["text"]) <= numbers(s["text"])), None)
        if source and not c["citations"]:
            c.update(citations=source["citations"], status=source["status"])
    return {"result": {"enough": True, "segments": checked, "mode": "gemini", "llmError": None}}


def _words(question: str, stems: set[str]) -> set[str]:
    return {f"“{w}”" for w in WORD.findall(question.lower()) if stem(w) in stems}


def _none(text: str) -> dict:
    return {"enough": False, "segments": [{"text": text, "citations": [], "status": "computed"}], "mode": "offline", "llmError": None}
