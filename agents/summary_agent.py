"""Executive summary agent: one page for leadership. Every claim cites feedback, comes from a count, or is marked as a proposal."""

from __future__ import annotations

import json

from prompts import prompt

from . import llm
from .evidence import claim, numbers, shorten, verify

SECTIONS = ("overview", "problems", "requests", "recommendations", "roadmap", "risks")
PROPOSALS = {"recommendations", "roadmap", "risks"}  # these are the writer's advice, so they may stand without a citation


def _people(g: dict) -> str:
    items = f"{g['mentions']} comment{'' if g['mentions'] == 1 else 's'}"
    return f"{items} from {g['customers']} customer{'' if g['customers'] == 1 else 's'}" if g.get("customers") is not None else items


def _count(text: str, citations: list[str] | None = None) -> dict:
    return {"text": text, "citations": citations or [], "status": "supported" if citations else "computed"}


def _share(facts: dict, mood: str) -> int:
    return round(100 * facts["sentiment"][mood] / max(1, facts["total"]))


def offline(facts: dict, evidence: list[dict]) -> dict:
    ids = {g["name"]: [e["id"] for e in evidence if e["group"] == g["name"]] for g in facts["themes"] + facts["requests"]}
    quotes = {}
    for e in evidence:
        quotes.setdefault(e["group"], e["text"])
    known = f" from {facts['customers']} customers" if facts.get("customers") else ""
    out: dict[str, list[dict]] = {k: [] for k in SECTIONS}
    out["overview"].append(_count(f"We read {facts['total']} comments{known}. {_share(facts, 'negative')}% are negative and {_share(facts, 'positive')}% are positive."))
    if facts["themes"]:
        top = facts["themes"][0]
        out["overview"].append(_count(f"The biggest problem is “{top['name']}”, with {_people(top)}.", ids[top["name"]]))
    for part, rows in (("problems", facts["themes"]), ("requests", facts["requests"])):
        for g in rows:
            trend = {"rising": " and rising", "falling": " and falling"}.get(g.get("trend") or "", "")
            out[part].append(_count(f"{g['name']}: {_people(g)}{trend}. One customer wrote: “{shorten(quotes.get(g['name'], ''), 140)}”", ids[g["name"]]))
    approved = [p for p in facts["priorities"] if p["decision"] == "Approved"]
    waiting = [p for p in facts["priorities"] if p["decision"] == "Undecided"]
    out["recommendations"] += [claim(f"Go ahead with “{p['name']}”. It is approved, with a score of {p['score']}.", [], True) for p in approved[:3]]
    out["recommendations"] += [claim(f"Decide on “{p['name']}”. It scores {p['score']} and is still waiting for approval.", [], True) for p in waiting[: 3 - len(approved[:3])]]
    for phase in ("Now", "Next", "Later"):
        names = [f"{i['name']} ({i['start']} to {i['end']})" for i in facts["roadmap"] if i["phase"] == phase]
        if names:
            out["roadmap"].append(_count(f"{phase}: {', '.join(names)}."))
    guessed = sum(not i["effortSet"] for i in facts["roadmap"])
    if guessed:
        out["risks"].append(_count(f"Dates may move. {guessed} of {len(facts['roadmap'])} roadmap items use a placeholder effort, not an engineering estimate."))
    out["risks"] += [_count(note) for note in facts["warnings"]]
    return out


def write(facts: dict, evidence: list[dict]) -> dict:
    """The model's raw draft. Raises LLMError when it can't be used."""
    raw = llm.json_reply(prompt("summary", facts=json.dumps(facts, ensure_ascii=False),
                                feedback="\n".join(f'<feedback ref="{e["ref"]}" about="{e["group"]}">{e["text"][:400]}</feedback>' for e in evidence)))
    if not isinstance(raw, dict) or not all(isinstance(raw.get(k), list) and raw[k] for k in ("overview", "problems", "recommendations")):
        raise llm.LLMError("Gemini left out required sections")
    return raw


def checked(raw: dict, facts: dict, evidence: list[dict]) -> dict:
    by_ref, known = {e["ref"]: e for e in evidence}, json.dumps(facts, ensure_ascii=False) + f" {_share(facts, 'negative')} {_share(facts, 'neutral')} {_share(facts, 'positive')}"
    out = {}
    for key in SECTIONS:
        rows = [r if isinstance(r, dict) else {"text": str(r)} for r in raw.get(key) or []] if isinstance(raw.get(key), list) else []
        out[key] = []
        for r in rows[:6]:
            if not r.get("text"):
                continue
            c = verify(str(r["text"])[:900], r.get("citations"), by_ref, key in PROPOSALS, known)
            said = numbers(c["text"])
            if not c["citations"]:
                if said - numbers(known):
                    c["status"] = "unsupported"  # a number that is in no fact, even in a proposal
                elif said and key not in PROPOSALS:
                    c["status"] = "computed"
            out[key].append(c)
    return out
