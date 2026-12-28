"""Sentiment agent: a small linear model stored as JSON, combined with the star rating when there is one."""

from __future__ import annotations

import json
import math
import re
from pathlib import Path

from preprocessing.normalization import normalise

_MODEL = json.loads(Path(__file__).with_name("sentiment_model.json").read_text(encoding="utf-8"))
CLASSES: list[str] = _MODEL["classes"]
SCORE: dict = _MODEL["score"]
TOKEN = re.compile(r"\b\w+\b")
# Reviews of physical products rarely contain software complaints, so these cues are added by hand.
NEGATIVE = re.compile(
    r"\b(crash\w*|freez\w*|froze|lag(?:s|gy|ging)?|bugs?|error\w*|fail\w*|broken|breaks?|confusing|frustrat\w*|annoying|slow\w*|stuck|"
    r"unable|cannot|can'?t|never|too (?:many|much|long)|lost|missing|double.charged|overcharged|wrong|nobody|ignored|useless|impossible|forever|worse|logs? me out|duplicate)\b", re.I)
POSITIVE = re.compile(r"\b(love\w*|great|excellent|awesome|easy|helpful|intuitive|fantastic|perfect|saved? (?:us|me)|fast|smooth|clean)\b", re.I)
SARCASM = re.compile(r"\b(?:great|nice|good|amazing|brilliant) (?:job|work|update)\b.*\b(?:break|broke|crash|slow|again|worse|lost)\w*|\blove (?:waiting|losing|how it (?:crash|fail|break))|thanks for nothing", re.I)


def predict(text: str) -> dict[str, float]:
    words = TOKEN.findall(normalise(text))
    counts: dict[str, int] = {}
    for gram in words + [f"{a} {b}" for a, b in zip(words, words[1:])]:
        if gram in _MODEL["terms"]:
            counts[gram] = counts.get(gram, 0) + 1
    weights = {g: (1 + math.log(n)) * _MODEL["terms"][g][0] for g, n in counts.items()}
    norm = math.sqrt(sum(w * w for w in weights.values())) or 1
    logits = [b + sum(w / norm * _MODEL["terms"][g][1 + i] for g, w in weights.items()) for i, b in enumerate(_MODEL["intercept"])]
    top = max(logits)
    exp = [math.exp(v - top) for v in logits]
    return {c: e / sum(exp) for c, e in zip(CLASSES, exp)}


def analyse(text: str, rating: float | None = None) -> dict:
    """Return the label, a score from -1 to 1, and whether the item needs a human look."""
    p = predict(text)
    score = p["positive"] - p["negative"]
    cues = len(POSITIVE.findall(text)) - len(NEGATIVE.findall(text))
    score = max(-1.0, min(1.0, score * 0.6 + 0.3 * max(-2, min(2, cues))))
    sarcastic = bool(SARCASM.search(text))
    if sarcastic:
        score = -0.7
    mismatch = False
    if rating:
        stars = (rating - 3) / 2
        mismatch = abs(stars) >= 0.5 and stars * score < -0.25
        score = 0.65 * stars + 0.35 * score
    label = "positive" if score > 0.2 else "negative" if score < -0.2 else "neutral"
    return {"sentiment": label, "sentimentScore": round(score, 3), "needsReview": sarcastic or mismatch}
