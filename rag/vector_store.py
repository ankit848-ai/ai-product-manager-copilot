"""ChromaDB collections, one per workspace, so the same feedback is never embedded twice."""

from __future__ import annotations

import hashlib
import logging
import os
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np

from .embeddings import choices, embed, embed_with

log = logging.getLogger(__name__)
_lock = threading.Lock()


@lru_cache(maxsize=1)
def client():
    import chromadb
    from chromadb.config import Settings

    folder = Path(os.getenv("CHROMA_PATH") or Path(__file__).resolve().parents[1] / ".data" / "chroma")
    folder.mkdir(parents=True, exist_ok=True)
    return chromadb.PersistentClient(str(folder), Settings(anonymized_telemetry=False))


def find(workspace: str):
    name = f"ws_{workspace}"
    return client().get_collection(name, embedding_function=None) if name in {c.name for c in client().list_collections()} else None


def index(workspace: str, items: list[dict], total: int = 0) -> tuple[np.ndarray, str]:
    """Bring the workspace's collection in line with its feedback, embedding only what is new. Returns vectors in item order.

    With a total, the items are one part of a larger set, so nothing is removed.
    """
    if not workspace:
        return embed([i["text"] for i in items])
    digest = {i["id"]: hashlib.sha1(i["text"].encode()).hexdigest() for i in items}
    with _lock:
        for model in choices(total or len(items)):
            found = find(workspace)
            if found is not None and (found.metadata or {}).get("model") != model:
                client().delete_collection(found.name)  # vectors from different models can't be compared
                found = None
            try:
                store = found or client().create_collection(f"ws_{workspace}", metadata={"model": model}, configuration={"hnsw": {"space": "cosine"}}, embedding_function=None)
                saved = store.get(include=["metadatas"])
                have = {i: (m or {}).get("digest") for i, m in zip(saved["ids"], saved["metadatas"])}
                gone = [] if total else [i for i in have if i not in digest]
                for n in range(0, len(gone), 1000):
                    store.delete(ids=gone[n : n + 1000])
                new = [i for i in items if have.get(i["id"]) != digest[i["id"]]]
                for n in range(0, len(new), 1000):
                    part = new[n : n + 1000]
                    store.upsert(ids=[i["id"] for i in part], documents=[i["text"] for i in part], embeddings=embed_with(model, [i["text"] for i in part]),
                                 metadatas=[{"digest": digest[i["id"]], "ref": i.get("ref") or "", "sentiment": i.get("sentiment") or ""} for i in part])
                rows = store.get(ids=list(digest) if total else None, include=["embeddings"])
                where = {i: n for n, i in enumerate(rows["ids"])}
                return np.asarray(rows["embeddings"], np.float32)[[where[i["id"]] for i in items]], model
            except Exception as exc:
                log.warning("Indexing with %s failed: %s", model, exc)
                error = exc
    raise RuntimeError("The feedback could not be embedded") from error
