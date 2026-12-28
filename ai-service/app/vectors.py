"""Embeddings, kept in ChromaDB so the same feedback is never embedded twice.

Small workspaces use the Gemini Embedding API when there is a key. Everything else uses MiniLM, a small open model
that runs on this computer, because embedding thousands of comments would use up a free Gemini quota.
"""

from __future__ import annotations

import hashlib
import logging
import os
import threading
import time
from functools import lru_cache
from pathlib import Path

import numpy as np
from langchain_chroma import Chroma
from langchain_core.embeddings import Embeddings

from . import llm
from .text import normalise

log = logging.getLogger(__name__)
LOCAL = "all-MiniLM-L6-v2"
_lock = threading.Lock()


class LocalEmbeddings(Embeddings):
    """MiniLM through ONNX. Batches are padded only to their longest text, which is about five times faster than the default."""

    @staticmethod
    @lru_cache(maxsize=1)
    def _load():
        import onnxruntime as ort
        from chromadb.utils.embedding_functions import ONNXMiniLM_L6_V2
        from tokenizers import Tokenizer

        source = ONNXMiniLM_L6_V2()
        for attempt in range(5):  # about 80 MB, once. Slow connections can drop it part way.
            try:
                source._download_model_if_not_exists()
                break
            except Exception as exc:
                if attempt == 4:
                    raise RuntimeError("The embedding model could not be downloaded. Check the connection and run npm run setup again.") from exc
                log.warning("The model download stopped, trying again.")
                time.sleep(3)
        folder = Path(source.DOWNLOAD_PATH) / source.EXTRACTED_FOLDER_NAME
        tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
        tokenizer.enable_truncation(max_length=128)
        tokenizer.enable_padding(pad_id=0, pad_token="[PAD]")
        return tokenizer, ort.InferenceSession(str(folder / "model.onnx"), providers=["CPUExecutionProvider"])

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        tokenizer, session = self._load()
        texts = [normalise(t) or " " for t in texts]
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
        out = np.zeros((len(texts), 384), np.float32)
        for start in range(0, len(order), 32):
            rows = order[start : start + 32]
            batch = tokenizer.encode_batch([texts[i] for i in rows])
            ids, mask = (np.array([getattr(e, k) for e in batch], np.int64) for k in ("ids", "attention_mask"))
            hidden = session.run(None, {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)})[0]
            mean = (hidden * mask[..., None]).sum(1) / mask.sum(1, keepdims=True)
            out[rows] = mean / np.linalg.norm(mean, axis=1, keepdims=True)
        return out.tolist()

    def embed_query(self, text: str) -> list[float]:
        return self.embed_documents([text])[0]


def _model(name: str) -> Embeddings:
    return LocalEmbeddings() if name == LOCAL else llm.embeddings()


def _choices(n: int) -> list[str]:
    small = llm.configured() and n <= int(os.getenv("GEMINI_EMBED_MAX", "300"))
    return [llm.embedding_model(), LOCAL] if small else [LOCAL]


def embed(texts: list[str]) -> tuple[np.ndarray, str]:
    """Vectors and the model that made them. Falls back from Gemini to the local model."""
    error: Exception | None = None
    for name in _choices(len(texts)):
        try:
            return np.array(_model(name).embed_documents(texts), np.float32), name
        except Exception as exc:
            log.warning("Embedding with %s failed: %s", name, exc)
            error = exc
    raise RuntimeError("No embedding model is available") from error


@lru_cache(maxsize=1)
def client():
    import chromadb
    from chromadb.config import Settings

    folder = Path(os.getenv("CHROMA_PATH") or Path(__file__).resolve().parents[2] / ".data" / "chroma")
    folder.mkdir(parents=True, exist_ok=True)
    return chromadb.PersistentClient(str(folder), Settings(anonymized_telemetry=False))


def _find(workspace: str):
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
        for model in _choices(total or len(items)):
            found = _find(workspace)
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
                    store.upsert(ids=[i["id"] for i in part], documents=[i["text"] for i in part], embeddings=_model(model).embed_documents([i["text"] for i in part]),
                                 metadatas=[{"digest": digest[i["id"]], "ref": i.get("ref") or "", "sentiment": i.get("sentiment") or ""} for i in part])
                rows = store.get(ids=list(digest) if total else None, include=["embeddings"])
                where = {i: n for n, i in enumerate(rows["ids"])}
                return np.asarray(rows["embeddings"], np.float32)[[where[i["id"]] for i in items]], model
            except Exception as exc:
                log.warning("Indexing with %s failed: %s", model, exc)
                error = exc
    raise RuntimeError("The feedback could not be embedded") from error


def search(workspace: str, question: str, k: int = 60) -> list[tuple[str, float]]:
    """Feedback closest in meaning, as (id, similarity from 0 to 1), through LangChain's Chroma store."""
    if not workspace:
        return []
    try:
        found = _find(workspace)
        if found is None or not found.count():
            return []
        store = Chroma(client=client(), collection_name=found.name, embedding_function=_model(found.metadata["model"]))
        return [(d.id, 1 - distance) for d, distance in store.similarity_search_with_score(question, k=min(k, found.count()))]
    except Exception as exc:  # the caller still has keyword search
        log.warning("Semantic search failed: %s", exc)
        return []


if __name__ == "__main__":
    LocalEmbeddings().embed_query("ready")
    print("The local embedding model is ready.")
