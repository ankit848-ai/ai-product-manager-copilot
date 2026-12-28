"""Finds the feedback behind a question, by keywords and by meaning (LangChain over ChromaDB)."""

from __future__ import annotations

import logging

from langchain_chroma import Chroma

from preprocessing.normalization import tokens

from . import vector_store
from .embeddings import model_for

log = logging.getLogger(__name__)
CLOSE = 0.38  # similarity below this was unrelated in checks on real reviews
FILLER = set(tokens("""complaints complaining complain problem pain points point top biggest main common most frequent customers customer users user asking ask requests requested request feature features
    last release since month week days year today recent recently latest feedback summary summarise summarize show list tell many count number happy unhappy sentiment feel feeling positive negative
    prioritise prioritize priority build fix next first work roadmap rank ranked important themes theme bugs bug issue mood wrong frustrated frustrating satisfied praise there about what which how why did does
    current overall reported report reporting saying mention mentioned mentions item items data say between compare november october december january february march april june july august september""")) | {"what", "which", "how", "why", "who", "when", "did", "doe", "are", "there", "their", "they", "about", "since", "last", "most", "top"}


def rank(question: str, items: list[dict]) -> tuple[set[str], list[dict]]:
    """Items that share the question's topic words, best match first."""
    topic = {t for t in tokens(question) if t not in FILLER}
    if not topic:
        return topic, []
    need = max(1, (len(topic) + 1) // 2)
    scored = []
    for i in items:
        words = tokens(i["text"])
        hit = topic & set(words)
        if len(hit) >= need:
            scored.append((len(hit) + 3 / (10 + len(words)), i))
    return topic, [i for _, i in sorted(scored, key=lambda s: -s[0])]


def search(workspace: str, question: str, k: int = 60) -> list[tuple[str, float]]:
    """Feedback closest in meaning, as (id, similarity from 0 to 1), through LangChain's Chroma store."""
    if not workspace:
        return []
    try:
        found = vector_store.find(workspace)
        if found is None or not found.count():
            return []
        store = Chroma(client=vector_store.client(), collection_name=found.name, embedding_function=model_for(found.metadata["model"]))
        return [(d.id, 1 - distance) for d, distance in store.similarity_search_with_score(question, k=min(k, found.count()))]
    except Exception as exc:  # the caller still has keyword search
        log.warning("Semantic search failed: %s", exc)
        return []
