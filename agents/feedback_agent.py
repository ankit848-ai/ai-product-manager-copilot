"""Feedback analysis agent: labels each item Bug, Feature Request, Complaint, Praise or Question."""

from __future__ import annotations

import re

REQUEST = re.compile(
    r"\b(please (?:add|provide|allow|support|include|bring|let)|feature request|would (?:love|like) (?:to (?:see|have|be able)|a|an)\b|"
    r"(?:need|want|wish)(?:s|ed)? (?:a|an|the|to be able|there (?:was|were)|for)\b|wish (?:i|we|it|you)|should (?:have|add|support|allow|provide|include|let)|"
    r"can you add|could you add|it would be (?:great|nice|good|helpful|useful)|missing (?:a|an)\b|let (?:us|me|users)|add (?:a|an|support|option|more)\b|give (?:us|me) (?:a|an)\b|any plans)",
    re.I,
)
CONDITIONAL = re.compile(r"\b(?:if|when|who|those|for) (?:you |they |we |someone )?(?:just |only |really )?(?:need|want)s?\b", re.I)
QUESTION = re.compile(r"^(?:how|what|why|when|where|who|is|are|can|does|do|will|could)\b.*\?", re.I | re.S)
BUG = re.compile(
    r"\b(crash\w*|bugs?|error\w*|broken|breaks?|not work\w*|(?:doesn'?t|does not|didn'?t|don'?t|won'?t|stopped|isn'?t|never) (?:work\w*|load\w*|open\w*|sync\w*|save\w*|respond\w*|connect\w*|arriv\w*|show\w*)|"
    r"freez\w*|froze|hang(?:s|ing|ed)?|stuck|glitch\w*|fail(?:s|ed|ing)?|flicker\w*|auto(?:matically)? (?:off|restart\w*)|restart\w* (?:itself|automatically)|switch(?:es|ed)? off|disconnect\w*|disappear\w*|blank)\b",
    re.I,
)


def categorise(text: str, sentiment: str, declared: str | None = None) -> str:
    """Label an item Bug, Feature Request, Complaint, Praise or Question."""
    wanted = re.sub(r"[_-]+", " ", (declared or "").strip().lower())
    for label in ("Bug", "Feature Request", "Complaint", "Praise", "Question"):
        if wanted == label.lower():
            return label
    if QUESTION.search(text.strip()) and len(text) < 220:
        return "Question"
    if REQUEST.search(CONDITIONAL.sub(" ", text)) and not (sentiment == "negative" and BUG.search(text)):
        return "Feature Request"
    if sentiment != "positive" and BUG.search(text):
        return "Bug"
    if sentiment == "positive":
        return "Praise"
    return "Complaint"
