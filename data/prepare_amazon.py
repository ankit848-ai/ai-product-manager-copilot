"""Turn the Amazon Reviews 2023 (Software) files into a CSV that Project Mythos can import.

List the apps with the most reviews:   python prepare_amazon.py FOLDER
Write one app's newest reviews:        python prepare_amazon.py FOLDER --app APP_ID --out reviews.csv --limit 3000

FOLDER holds Software.jsonl.gz and meta_Software.jsonl.gz from https://amazon-reviews-2023.github.io/
Source: Hou et al., "Bridging Language and Items for Retrieval and Recommendation", arXiv:2403.03952.
"""

import argparse
import csv
import gzip
import hashlib
import html
import json
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path


def rows(path: Path):
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            yield json.loads(line)


def clean(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(text or ""))).strip()


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("folder", type=Path)
    p.add_argument("--app")
    p.add_argument("--out", type=Path, default=Path("amazon_reviews.csv"))
    p.add_argument("--limit", type=int, default=3000)
    p.add_argument("--until", default="9999", help="leave out reviews after this date, because the newest months are often thin")
    p.add_argument("--since", default="2021-01-01", help="when listing apps, count reviews from this date")
    a = p.parse_args()
    reviews = a.folder / "Software.jsonl.gz"

    if not a.app:
        since = datetime.fromisoformat(a.since).replace(tzinfo=timezone.utc).timestamp() * 1000
        count, low, latest = Counter(), Counter(), {}
        for r in rows(reviews):
            app = r["parent_asin"]
            latest[app] = max(latest.get(app, 0), r["timestamp"])
            if r["timestamp"] >= since and len(r["text"].split()) >= 5:
                count[app] += 1
                low[app] += r["rating"] <= 3
        names = {m["parent_asin"]: m["title"] for m in rows(a.folder / "meta_Software.jsonl.gz") if m["parent_asin"] in count}
        for app, n in count.most_common(40):
            print(f"{app}  {n:>6} reviews  {low[app] / n:>4.0%} low  latest {datetime.fromtimestamp(latest[app] / 1000, timezone.utc):%Y-%m-%d}  {(names.get(app) or '?')[:60]}")
        return

    found, seen = [], set()
    for r in rows(reviews):
        text = clean(r["text"])
        key = (r["user_id"], text)
        if r["parent_asin"] == a.app and len(text.split()) >= 5 and key not in seen:
            seen.add(key)
            found.append((r["timestamp"], r["user_id"], r["rating"], text[:3000]))
    found = [f for f in found if f"{datetime.fromtimestamp(f[0] / 1000, timezone.utc):%Y-%m-%d}" <= a.until]
    found.sort(reverse=True)
    found = found[: a.limit]
    with open(a.out, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["customer_id", "date", "rating", "source", "text"])
        for when, user, rating, text in found:
            # A short code keeps customers apart without carrying Amazon's own ID.
            w.writerow(["A" + hashlib.sha256(user.encode()).hexdigest()[:10], f"{datetime.fromtimestamp(when / 1000, timezone.utc):%Y-%m-%d}", int(rating), "Amazon review", text])
    if found:
        print(f"{len(found)} reviews from {len({u for _, u, _, _ in found})} customers, {datetime.fromtimestamp(found[-1][0] / 1000, timezone.utc):%Y-%m-%d} to {datetime.fromtimestamp(found[0][0] / 1000, timezone.utc):%Y-%m-%d}, saved to {a.out}")


if __name__ == "__main__":
    main()
