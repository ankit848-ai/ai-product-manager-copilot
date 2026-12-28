"""Roadmap agent: proposes what to build now, next and later.

The order follows the Product Manager's decisions first, then the priority score, which already weighs impact against effort.
Items are then placed by how much the team can finish in each period. Every placement comes with its reason, and the PM can move anything.
"""

from __future__ import annotations

ROOM = (("Now", 4), ("Next", 8), ("Later", float("inf")))  # weeks of work that fit in each period


def _why(item: dict, place: int) -> str:
    """Only facts that stay true when the PM moves the card. Dates, effort and approval are shown live beside it."""
    count, one = (item["customers"], "customer") if item.get("customers") is not None else (item["mentions"], "comment")
    parts = [f"Ranked {place} with a score of {item['score']:g}, from {count} {one}{'' if count == 1 else 's'}."]
    if item.get("severity") == "high":
        parts.append("It is severe.")
    if item.get("trend") == "rising":
        parts.append("Mentions are rising.")
    return " ".join(parts)


def propose(items: list[dict], team: float, limit: int = 12) -> list[dict]:
    """Ordered roadmap items: itemId, phase, order and reason. Rejected items are left out."""
    ranked = sorted((i for i in items if i["decision"] != "Rejected"), key=lambda i: -i["score"])
    place = {i["itemId"]: n for n, i in enumerate(ranked, 1)}
    chosen = sorted(ranked, key=lambda i: i["decision"] != "Approved")[:limit]  # a stable sort, so score order is kept
    out, period, load = [], 0, 0.0
    for order, item in enumerate(chosen):
        weeks = round(item["effort"] / max(team, 0.5), 1)
        while load and load + weeks > ROOM[period][1]:  # one long item may fill a period on its own
            period, load = period + 1, 0.0
        out.append({"itemId": item["itemId"], "phase": ROOM[period][0], "order": order, "reason": _why(item, place[item["itemId"]])})
        load += weeks
    return out
