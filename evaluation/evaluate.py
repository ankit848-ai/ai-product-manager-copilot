"""Measure theme accuracy against labelled feedback.

uv run python -m evaluation.evaluate data/tasklane_theme_labels.csv       (columns: message, theme)
Share two labellers' files to also see how far people agree:  -m evaluation.evaluate mine.csv theirs.csv
"""

import csv
import sys
from collections import Counter

from sklearn.metrics import adjusted_rand_score, cohen_kappa_score, v_measure_score

from agents import feedback_agent, sentiment_agent, theme_agent
from preprocessing.masking import mask_pii
from rag import embeddings as models


def load(path: str) -> dict[str, str]:
    with open(path, encoding="utf-8-sig") as f:
        return {r["message"]: r["theme"].strip() for r in csv.DictReader(f) if (r.get("theme") or "").strip()}


def score(labels: dict[str, str], embeddings: bool = True) -> dict:
    pools: dict[str, list[dict]] = {"pain_point": [], "feature_request": []}
    for n, message in enumerate(labels):
        mood = sentiment_agent.analyse(message)["sentiment"]
        kind = "feature_request" if feedback_agent.categorise(message, mood) == "Feature Request" else "pain_point"
        pools[kind].append({"id": message, "text": mask_pii(message)[0]})
    guess: dict[str, str] = {}
    rows = []
    for kind, items in pools.items():
        found, model = models.embed([i["text"] for i in items]) if embeddings and items else (None, "")
        for g, group in enumerate(theme_agent.extract(items, kind, found, model)["groups"]):
            top, hits = Counter(labels[i] for i in group["feedbackIds"]).most_common(1)[0]
            rows.append((group["name"], top, hits, len(group["feedbackIds"])))
            for i in group["feedbackIds"]:
                guess.setdefault(i, f"{kind}{g}")
    placed = [m for m in labels if m in guess]
    correct, total = sum(r[2] for r in rows), sum(r[3] for r in rows)
    truth, found = [labels[m] for m in placed], [guess[m] for m in placed]
    return {"items": len(labels), "placed": round(len(placed) / len(labels), 3), "precision": round(correct / total, 3),
            "v_measure": round(v_measure_score(truth, found), 3), "adjusted_rand": round(adjusted_rand_score(truth, found), 3), "groups": rows}


if __name__ == "__main__":
    first = load(sys.argv[1])
    result = score(first)
    for name, label, hits, size in result.pop("groups"):
        print(f"  {name:<32} mostly “{label}”: {hits} of {size}")
    print("With embeddings:", result)
    print("TF-IDF only:    ", {k: v for k, v in score(first, embeddings=False).items() if k != "groups"})
    if len(sys.argv) > 2:
        second = load(sys.argv[2])
        both = [m for m in first if m in second]
        print(f"Agreement between labellers on {len(both)} items (Cohen's kappa): {cohen_kappa_score([first[m] for m in both], [second[m] for m in both]):.2f}")
