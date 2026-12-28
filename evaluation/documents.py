"""Score generated PRDs and the executive summary against the SRS rules: specific to the product, backed by evidence, testable.

uv run python -m evaluation.documents                                   (demo data, 6 PRDs)
uv run python -m evaluation.documents reviews.csv --text text --count 4

Uses Gemini when GEMINI_API_KEY is set and the offline writers otherwise. The drafts and a scoring sheet for people go to .data/evaluation/.
These checks find missing evidence and vague wording. They can't judge whether a PRD is a good idea, so people still need to score it.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from collections import Counter
from pathlib import Path

from dotenv import load_dotenv

from agents.evidence import numbers
from orchestration import graph
from preprocessing.normalization import tokens

VAGUE = re.compile(r"\b(easy|easily|fast|quickly|better|properly|correctly|seamless(ly)?|smooth(ly)?|user[- ]friendly|intuitive|as expected|improved?|appropriate(ly)?|efficient(ly)?)\b", re.I)
QUESTIONS = ["Is it specific to this product? (1 to 5)", "Does the cited feedback support it? (1 to 5)", "Could a tester check the criteria? (1 to 5)", "Would you use it as a first draft? (1 to 5)", "Notes"]


def load(path: str, column: str, limit: int) -> list[dict]:
    with open(path, encoding="utf-8-sig") as f:
        rows = [r for r in csv.DictReader(f) if (r.get(column) or "").strip()][:limit]
    done = graph.process([{"text": r[column], "customerId": r.get("customer_id") or None} for r in rows])
    kept = [(r, d) for r, d in zip(rows, done, strict=True) if not d.get("reject")]
    return [{"id": f"id{n}", "ref": f"F-{n}", "text": d["rawText"], "sentiment": d["sentiment"], "category": d["category"], "source": r.get("channel") or "Upload", "customerId": r.get("customer_id") or None} for n, (r, d) in enumerate(kept, 1)]


def share(hits: int, total: int) -> float | None:
    return round(hits / total, 3) if total else None


def score_prds(prds: list[dict], evidence: dict[str, str]) -> dict:
    """Each measure is a share from 0 to 1. A sentence repeated across PRDs counts as generic, because it fits any product."""
    main = [(p, c) for p in prds for c in p["requirements"] + p["stories"]]
    said = Counter(c["text"].lower() for p in prds for c in p["requirements"])
    rules = [k for p in prds for s in p["stories"] for k in s["criteria"]]
    line = lambda k: f"{k['when']} {k['then']}".lower()
    repeated = Counter(line(k) for k in rules)
    specific = [c for p in prds for c in p["requirements"] if said[c["text"].lower()] == 1 and len(set(tokens(c["text"])) & {t for i in c["citations"] for t in tokens(evidence.get(i, ""))}) >= 2]
    return {
        "requirements": sum(len(p["requirements"]) for p in prds), "stories": sum(len(p["stories"]) for p in prds), "criteria": len(rules),
        "specific": share(len(specific), sum(said.values())),
        "cited": share(sum(any(i in evidence for i in c["citations"]) for _, c in main), len(main)),
        "evidence_matches": share(sum(c["status"] == "supported" for _, c in main), len(main)),
        "criteria_complete": share(sum(all(k[w].strip() for w in ("given", "when", "then")) for k in rules), len(rules)),
        "criteria_without_vague_words": share(sum(not VAGUE.search(k["then"]) for k in rules), len(rules)),
        "criteria_not_repeated": share(sum(repeated[line(k)] == 1 for k in rules), len(rules)),
    }


def score_summary(content: dict, facts: dict, evidence: dict[str, str]) -> dict:
    lines = [c for part in content.values() for c in part]
    known = numbers(json.dumps(facts, ensure_ascii=False) + " " + " ".join(evidence.values())) | {str(round(100 * v / max(1, facts["total"]))) for v in facts["sentiment"].values()}
    return {"points": len(lines), "traceable": share(sum(c["status"] in ("supported", "computed", "assumption") for c in lines), len(lines)), "numbers_from_the_data": share(sum(not numbers(c["text"]) - known for c in lines), len(lines))}


def main() -> None:
    ask = argparse.ArgumentParser()
    ask.add_argument("file", nargs="?", default="data/tasklane_feedback.csv")
    ask.add_argument("--text", default="message")
    ask.add_argument("--count", type=int, default=6)
    ask.add_argument("--rows", type=int, default=1000)
    opt = ask.parse_args()
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
    items = load(opt.file, opt.text, opt.rows)
    by_id = {i["id"]: i for i in items}
    found = graph.analyse(items)
    groups = found["groups"]
    for g in groups:
        who = {by_id[i]["customerId"] for i in g["feedbackIds"] if by_id[i]["customerId"]}
        g["mentions"], g["customers"] = len(g["feedbackIds"]), len(who) or None
    groups.sort(key=lambda g: -g["mentions"])
    pick = lambda g, n: [by_id[i] for i in dict.fromkeys(list(g.get("exampleIds") or []) + list(g["feedbackIds"]))][:n]
    out = Path(".data/evaluation")
    out.mkdir(parents=True, exist_ok=True)
    prds, modes = [], Counter()
    for g in groups[: opt.count]:
        r = graph.write_prd({"name": g["name"], "kind": g["kind"], "mentions": g["mentions"], "uniqueCustomers": g["customers"], "reasoning": ""}, pick(g, 40), [])
        prds.append(r["content"])
        modes[r["mode"]] += 1
        if r.get("llmError"):
            print("Gemini failed, so this PRD was written offline:", r["llmError"])
    brief = lambda kind, n: [{"name": g["name"], "mentions": g["mentions"], "customers": g["customers"], "trend": None} for g in groups if g["kind"] == kind][:n]
    facts = {"total": len(items), "customers": len({i["customerId"] for i in items if i["customerId"]}) or None, "sentiment": {m: sum(i["sentiment"] == m for i in items) for m in ("negative", "neutral", "positive")},
             "themes": brief("pain_point", 5), "requests": brief("feature_request", 3), "priorities": [{"name": g["name"], "score": g["mentions"], "decision": "Undecided"} for g in groups[:5]], "roadmap": [], "warnings": []}
    named = {g["name"] for g in facts["themes"] + facts["requests"]}
    quotes = [{"id": e["id"], "ref": e["ref"], "text": e["text"], "group": g["name"]} for g in groups if g["name"] in named for e in pick(g, 4)]
    summary = graph.write_summary(facts, quotes)
    evidence = {i["id"]: i["text"] for i in items}
    result = {"file": opt.file, "rows": len(items), "written_by": dict(modes), "prds": score_prds(prds, evidence), "summary": {"written_by": summary["mode"], **score_summary(summary["content"], facts, evidence)}}
    (out / "drafts.json").write_text(json.dumps({"result": result, "prds": prds, "summary": summary["content"]}, indent=2, ensure_ascii=False), encoding="utf-8")
    with open(out / "scoring_sheet.csv", "w", newline="", encoding="utf-8-sig") as f:
        sheet = csv.writer(f)
        sheet.writerow(["Document", "Reviewer", *QUESTIONS])
        sheet.writerows([[p["title"], "", *[""] * len(QUESTIONS)] for p in prds] + [["Executive summary", "", *[""] * len(QUESTIONS)]])
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
