"""Text clean-up: encoding, lower case, links, emoji, language, and word stems (NLTK)."""

from __future__ import annotations

import html
import re
import unicodedata
from functools import lru_cache

from nltk.stem.snowball import SnowballStemmer
from nltk.tokenize import RegexpTokenizer
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS

URL = re.compile(r"(?:https?://|www\.)\S+", re.I)
EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]")


def fix_encoding(text: str) -> str:
    text = html.unescape(text)
    text = "".join(c if c in "\n\t" or unicodedata.category(c)[0] != "C" else " " for c in text)
    return re.sub(r"[ \t]+", " ", text).strip()


def normalise(text: str) -> str:
    """Lower-cased text without links, emoji or repeated characters. Used for analysis only."""
    text = EMOJI.sub(" ", URL.sub(" ", text)).lower()
    text = re.sub(r"(.)\1{3,}", r"\1\1", text)
    return re.sub(r"\s+", " ", text).strip()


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


STOP = set(ENGLISH_STOP_WORDS) | set("""
    good bad nice best worst better great awesome excellent super poor worse ok okay average amazing perfect fine cheap low high
    product products item buy bought buying purchase purchased money value waste worth price rs flipkart amazon phone mobile device app application
    really just also like dont don doesn didn isn wont won cant can couldn im ive its it's one two first day days month months week weeks time times year years
    use used using user users work works working want wants need needs please add adding make makes thing things lot bit much many got get gets getting
    really quite overall problem problems issue issues experience happy satisfied disappointed recommend review reviews star stars know think say said tell
    even still always never every new old way going go going does did having come comes coming give gives given take takes took keep keeps
    email number name ip link hai nahi ka ki ke very not too all any no yes sir hello hi thank thanks guys people love loved hate would could should us let able
    expect expected expecting start started look looking properly normal seen poco redmi boat brand company according mark range available totally
    function functions feature features option options quality performance usage return refund exchange customer service rate worthless total received receive
    thought tried try trying wish wished feature request support team possible right right now currently today yesterday ago later soon""".split())
WORD = re.compile(r"[a-z][a-z'+-]{2,}|[245]g|2fa|ui")
WORDS, SNOWBALL = RegexpTokenizer(WORD.pattern), SnowballStemmer("english")  # NLTK

KEEP = {"added": "add", "adding": "add", "adds": "add"}  # Snowball turns "added" into "ad", the same as "ads"


@lru_cache(maxsize=50_000)
def stem(word: str) -> str:
    """Joins notification/notifications and crash/crashes/crashing."""
    word = word.split("'")[0]
    return KEEP.get(word) or SNOWBALL.stem(word)


def tokens(text: str) -> list[str]:
    return [stem(w) for w in WORDS.tokenize(normalise(text)) if w not in STOP and stem(w) not in STOP]
