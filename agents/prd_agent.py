"""PRD agent: writes requirements, user stories and acceptance criteria. Every claim carries its feedback, or is flagged."""

from __future__ import annotations

import json
import re

from prompts import prompt

from . import llm
from .evidence import claim, shorten, verify

WANT = re.compile(
    r"(?:please |can you |could you |would like (?:to have |to see )?|would love (?:to have |to see )?|(?:we |i |still )?(?:need|want|wish for)s? (?:the |an? )?(?:ability |option )?(?:to )?|"
    r"it would be (?:great|nice|good|helpful|useful) (?:to have |to |if )?|let (?:us|me|users) )(.{6,110}?)(?:[.!?;]|,? (?:so|because|instead|since)\b|$)", re.I)


# Offline acceptance criteria by kind of problem: (words to look for, when, then). Limits are left for the PM to set, never invented.
CHECKS = [
    (r"charg|bill|refund|invoice|payment|paid|subscri|cancel", [("the next billing date passes", "the account shows one correct charge, or none after a cancellation"), ("they cancel in the app", "a confirmation with the end date is shown and no later charge is made")]),
    (r"log ?in|sign ?in|sign ?up|password|account|verif", [("they enter the right details", "they reach their home screen without signing in again"), ("they ask to reset the password", "the reset message arrives and the new password works at the first try")]),
    (r"crash|clos(?:e|es|ing) (?:by )?itself|freez|frozen|hang|black screen", [("they use that screen for the test period the team sets", "the app stays open and no crash is logged"), ("they open the app again after a failure", "it returns to the same place with nothing lost")]),
    (r"slow|load|buffer|lag|takes? (?:forever|ages|too long|\w+ (?:seconds|minutes))|wait", [("they open that screen", "it is ready within the time limit the team sets, on a normal connection"), ("the connection drops while it loads", "a message with a retry button appears instead of an endless wait")]),
    (r"sync|lost|disappear|missing|delet|sav(?:e|ed|ing)", [("they change the item on one device and open it on another", "both devices show the same content"), ("the change can't be saved", "the app keeps it, says so, and sends it when the connection is back")]),
    (r"notif|alert|remind|ping", [("the event they chose happens", "one notification arrives within the time limit the team sets"), ("they turn that notification off", "it no longer arrives on any device")]),
    (r"search|find|filter|browse", [("they search for the exact name of an existing item", "that item is the first result"), ("nothing matches", "the page says so and suggests what to try")]),
    (r"\bads?\b|advert|commercial", [("they play something on their plan", "the number and length of ads match what the plan describes"), ("an ad ends", "playback continues from the same point")]),
    (r"play|stream|video|audio|sound|subtitle|picture", [("they press play", "picture and sound start together and continue without stopping"), ("they leave and come back", "it resumes from the same point")]),
    (r"support|help|reply|respon|customer service", [("they send a request", "they get a case number and a reply within the time limit the team sets"), ("they ask for an update", "the current status of the same case is shown")]),
    (r"confus|hard to|difficult|menu|button|layout|navigat", [("a new user is asked to do this task without help", "they finish it in the number of steps the team sets"), ("they pick the wrong option", "they can go back without losing their work")]),
]
GENERAL = [("they repeat the same steps", "the task completes and the reported problem does not appear"), ("the same steps fail for any reason", "the message says what went wrong and what to do next")]


def _checks(text: str, used: set) -> list[dict]:
    """Two criteria that fit the problem and aren't already used in this PRD."""
    fits = [pair for pair in next((pairs for words, pairs in CHECKS if re.search(rf"\b(?:{words})", text, re.I)), []) if pair not in used]
    fits += [pair for pair in GENERAL if pair not in used and len(fits) < 2][: 2 - len(fits)]
    used.update(fits)
    return [{"given": f"a customer in the situation described: “{shorten(text, 80)}”", "when": when, "then": then} for when, then in fits or GENERAL[:1]]


def _wish(text: str) -> str | None:
    m = WANT.search(text)
    return shorten(m.group(1), 100) if m else None


def offline(opportunity: dict, evidence: list[dict]) -> dict:
    name, request = opportunity["name"], opportunity["kind"] == "feature_request"
    ids = [e["id"] for e in evidence]
    top = evidence[: max(3, min(4, len(evidence)))]
    who = f"{opportunity['uniqueCustomers']} different customers" if opportunity.get("uniqueCustomers") is not None else "an unknown number of customers (the import had no customer IDs)"
    requirements, stories, used = [], [], set()
    for n, e in enumerate(top, 1):
        wish = _wish(e["text"]) if request else None
        body = f"Deliver what the customer asked for: “{wish}”" if wish else f"Resolve this reported problem: “{shorten(e['text'])}”"
        requirements.append({"id": f"R{n}", "priority": "Must" if n <= 2 else "Should", **claim(body, [e["id"]])})
        stories.append({
            "id": f"US{n}", "title": shorten(wish or e["text"], 60).capitalize() if wish else shorten(e["text"], 60),
            "story": f"As a customer affected by “{name.lower()}”, I want " + (f"this to be possible: “{wish}”" if wish else f"the problem in {e['ref']} fixed") + ", so that I can finish what I was doing.",
            "criteria": [{"given": f"a customer who asked for “{wish}”", "when": "they open the place where they would use it", "then": f"they can do exactly this: “{wish}”"},
                         {"given": "a customer who doesn't need it", "when": f"“{shorten(wish, 60)}” is released", "then": "their current way of working is unchanged"}] if wish else _checks(e["text"], used),
            "citations": [e["id"]], "status": "supported",
        })
    return {
        "title": f"{'Add' if request else 'Fix'}: {name}",
        "problem": [claim(f"{opportunity['mentions']} feedback items from {who} {'ask for this' if request else 'describe this problem'}.", ids[:20])]
        + [claim(f"In a customer's words: “{shorten(e['text'], 200)}”", [e["id"]]) for e in top[:2]],
        "users": [claim(f"Customers who wrote in through {', '.join(sorted({e.get('source') or 'an upload' for e in evidence})[:4])}.", ids[:10])],
        "goals": [claim(f"Fewer customers {'asking for' if request else 'reporting'} “{name.lower()}” after release.", [], True)],
        "requirements": requirements,
        "metrics": [claim("New feedback in this theme falls by a target the PM sets. Compare the four weeks before and after release.", [], True)],
        "questions": [claim("How large is the group affected beyond the customers who wrote in?", [], True), claim("What is the engineering estimate? The effort used for ranking is a starting assumption.", [], True)],
        "stories": stories,
    }


def write(opportunity: dict, evidence: list[dict], analytics: list[dict], instructions: str) -> dict:
    """The model's raw draft. Raises LLMError when it can't be used."""
    raw = llm.json_reply(prompt("prd", opportunity=json.dumps({k: opportunity.get(k) for k in ("name", "kind", "mentions", "uniqueCustomers", "reasoning")}, ensure_ascii=False),
                                usage=json.dumps(analytics, ensure_ascii=False) if analytics else "none was imported",
                                feedback="\n".join(f'<feedback ref="{e["ref"]}">{e["text"][:600]}</feedback>' for e in evidence[:40]), guidance=instructions or "none"))
    if not isinstance(raw, dict) or not raw.get("requirements") or not raw.get("stories"):
        raise llm.LLMError("Gemini left out required sections")
    return raw


def checked(raw: dict, evidence: dict[str, dict], name: str, known: str) -> dict:
    def rows(key: str) -> list[dict]:
        found = raw.get(key)
        return [r if isinstance(r, dict) else {"text": str(r)} for r in found] if isinstance(found, list) else []

    def section(key: str, assumption: bool = False) -> list[dict]:
        return [verify(str(r["text"]), r.get("citations"), evidence, assumption, known) for r in rows(key) if r.get("text")]

    out = {"title": str(raw.get("title") or name)[:160]}
    for key, proposal in (("problem", False), ("users", True), ("goals", True)):
        out[key] = section(key, proposal)
    out["requirements"] = [
        {"id": f"R{n}", "priority": r.get("priority") if r.get("priority") in ("Must", "Should", "Could") else "Should", **verify(str(r["text"]), r.get("citations"), evidence, known=known)}
        for n, r in enumerate((r for r in rows("requirements") if r.get("text")), 1)]
    out["metrics"], out["questions"] = section("metrics", True), section("questions", True)
    out["stories"] = []
    for n, s in enumerate((s for s in rows("stories") if s.get("story")), 1):
        c = verify(str(s["story"]), s.get("citations"), evidence, known=known)
        out["stories"].append({
            "id": f"US{n}", "title": str(s.get("title") or f"Story {n}")[:120], "story": c["text"], "citations": c["citations"], "status": c["status"],
            "criteria": [{k: str(k2.get(k) or "") for k in ("given", "when", "then")} for k2 in (s.get("criteria") or []) if isinstance(k2, dict)]})
    return out
