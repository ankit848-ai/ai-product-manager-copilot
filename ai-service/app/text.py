"""Cleaning, privacy masking, spam filtering, language flags and category labels."""

from __future__ import annotations

import hashlib
import html
import re
import unicodedata

EMAIL = re.compile(r"\b[\w.%+-]+@[\w-]+(?:\.[\w-]+)+\b")
CARD = re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)")
PHONE = re.compile(r"(?<![\w.])(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,5}\)[\s.-]?)?\d{2,5}(?:[\s.-]?\d{2,5}){1,4}(?![\w.])")
IP = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
# Names are only masked where the wording introduces a person. Free-floating names need review.
NAME_WORD = r"[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2}"
NAME = re.compile(
    rf"((?i:\bmy name is|\bmy name's|\bthis is|\bregards,?|\bthanks,|\bsincerely,?|\bcontact|\bcall|\bspoke (?:to|with)|\bagent|\bmr\.?|\bmrs\.?|\bms\.?|\bdr\.?)\s+)({NAME_WORD})"
)
NAME_LOWER = re.compile(r"(?i)(\bmy name is\s+)([a-z]+(?:\s+(?!and\b|my\b|i\b|the\b|from\b)[a-z]+)?)")
NOT_NAMES = {
    "Support", "Customer", "Service", "The", "This", "My", "App", "Android", "Google", "Team", "Quality",
    "Center", "Centre", "Care", "Best", "Good", "Bad", "Very", "Not", "Slack", "Jira", "Mobile",
}
URL = re.compile(r"(?:https?://|www\.)\S+", re.I)
SPAM = re.compile(r"\b(free crypto|casino|viagra|buy followers|click here to win|earn \$?\d+ (?:a|per) day|whatsapp me for)\b", re.I)
EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]")


def mask_pii(text: str) -> tuple[str, int]:
    """Replace personal details with labels. Returns the masked text and how many were masked."""
    count = 0

    def swap(label: str):
        def inner(_m: re.Match) -> str:
            nonlocal count
            count += 1
            return label
        return inner

    text = EMAIL.sub(swap("[email]"), text)
    text = IP.sub(swap("[ip]"), text)
    text = CARD.sub(swap("[number]"), text)

    def phone(m: re.Match) -> str:
        nonlocal count
        digits = re.sub(r"\D", "", m.group())
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", m.group()) or not 10 <= len(digits) <= 13:
            return m.group()
        count += 1
        return "[phone]"

    text = PHONE.sub(phone, text)

    def name(m: re.Match) -> str:
        nonlocal count
        if m.group(2).split()[0] in NOT_NAMES:
            return m.group()
        count += 1
        return f"{m.group(1)}[name]"

    text = NAME.sub(name, text)
    text = NAME_LOWER.sub(name, text)
    return text, count


def fix_encoding(text: str) -> str:
    text = html.unescape(text)
    text = "".join(c if c in "\n\t" or unicodedata.category(c)[0] != "C" else " " for c in text)
    return re.sub(r"[ \t]+", " ", text).strip()


def normalise(text: str) -> str:
    """Lower-cased text without links, emoji or repeated characters. Used for analysis only."""
    text = EMOJI.sub(" ", URL.sub(" ", text)).lower()
    text = re.sub(r"(.)\1{3,}", r"\1\1", text)
    return re.sub(r"\s+", " ", text).strip()


def fingerprint(text: str) -> str:
    return hashlib.sha1(re.sub(r"[^\w]+", " ", text.lower()).strip().encode()).hexdigest()


def reject_reason(text: str) -> str | None:
    norm = re.sub(r"[^\w ]+", " ", normalise(text)).strip()
    if not norm:
        return "Only a link" if URL.search(text) else "Empty"
    if SPAM.search(text):
        return "Spam"
    letters = re.sub(r"\W", "", norm)
    if len(set(letters)) <= 2 and len(re.sub(r"\W", "", text)) > 2 and letters != "ok":
        return "Not readable"
    if len(norm.split()) < 2 or len(letters) < 6:
        return "Too short"
    return None


ENGLISH = set("the is it and to of in for this that not on with my was are very good but have you product phone app when after please add can i we".split())
LATIN_HINTS = {
    "es": set("el la los muy que para una por con está pero lento funciona gracias aplicación".split()),
    "fr": set("le les très est une pour avec mais ne pas des lent merci application".split()),
    "de": set("der die das ist nicht und sehr mit für ein eine langsam aber".split()),
    "hi-Latn": set("hai bahut accha acha nahi ka ki ke mein bohot kharab yeh aur ekdum".split()),
}


def language(text: str) -> str:
    if re.search(r"[\u0900-\u097F]", text):
        return "hi"
    letters = [c for c in text if c.isalpha()]
    if letters and sum(ord(c) > 0x24F for c in letters) / len(letters) > 0.3:
        return "other"
    words = re.findall(r"[^\W\d_]+", text.lower())
    if not words:
        return "en"
    english = sum(w in ENGLISH for w in words)
    best, hits = max(((k, sum(w in v for w in words)) for k, v in LATIN_HINTS.items()), key=lambda x: x[1])
    return best if hits >= 2 and hits > english else "en"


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
