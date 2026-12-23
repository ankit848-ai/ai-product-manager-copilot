"""Train the small offline sentiment model and report its score on held-out reviews.

Usage: uv run python scripts/train_sentiment.py path/to/reviews.csv
The CSV needs the columns Summary, Rate and Sentiment. Weights are saved as JSON, so no pickle is loaded at run time.
"""

import csv
import json
import random
import sys
from pathlib import Path

import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score

sys.path.insert(0, str(Path(__file__).resolve().parent))
from app.text import normalise  # noqa: E402

rows = list(csv.DictReader(open(sys.argv[1], encoding="utf-8", errors="replace")))
seen, data = set(), []
for r in rows:
    text, label = normalise(r["Summary"] or ""), (r["Sentiment"] or "").lower()
    # Drop the demo product and repeated texts, so the test score is not inflated.
    if len(text) < 6 or text in seen or label not in {"positive", "neutral", "negative"} or r["product_name"].startswith("POCO C31"):
        continue
    seen.add(text)
    data.append((text, label))
random.Random(7).shuffle(data)
cut = int(len(data) * 0.85)
train, test = data[:cut], data[cut:]
vec = TfidfVectorizer(ngram_range=(1, 2), min_df=6, max_features=9000, sublinear_tf=True, token_pattern=r"(?u)\b\w+\b")
x = vec.fit_transform([t for t, _ in train])
clf = LogisticRegression(max_iter=2000, C=3, class_weight="balanced").fit(x, [y for _, y in train])
pred = clf.predict(vec.transform([t for t, _ in test]))
truth = [y for _, y in test]
score = {
    "train": len(train), "test": len(test),
    "accuracy": round(accuracy_score(truth, pred), 3),
    "macro_f1": round(f1_score(truth, pred, average="macro"), 3),
    "majority_baseline": round(max(truth.count(c) for c in set(truth)) / len(truth), 3),
}
terms = vec.get_feature_names_out()
out = {
    "classes": clf.classes_.tolist(), "intercept": np.round(clf.intercept_, 4).tolist(), "score": score,
    "terms": {t: [round(float(vec.idf_[i]), 3), *np.round(clf.coef_[:, i], 3).tolist()] for i, t in enumerate(terms)},
}
Path(__file__).resolve().parent.joinpath("app/sentiment_model.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
print(score)
