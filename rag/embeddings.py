"""Embedding models.

Small workspaces use the Gemini Embedding API when there is a key. Everything else uses MiniLM, a small open model
that runs on this computer, because embedding thousands of comments would use up a free Gemini quota.
"""

from __future__ import annotations

import logging
import os
import time
from functools import lru_cache
from pathlib import Path

import numpy as np
from langchain_core.embeddings import Embeddings

from agents import llm
from orchestration import trace
from preprocessing.normalization import normalise

from .chunking import chunks

log = logging.getLogger(__name__)
LOCAL = "all-MiniLM-L6-v2"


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


def model_for(name: str) -> Embeddings:
    return LocalEmbeddings() if name == LOCAL else llm.embeddings()


def choices(n: int) -> list[str]:
    """Models to try, in order, for a workspace of n items."""
    small = llm.configured() and n <= int(os.getenv("GEMINI_EMBED_MAX", "300"))
    return [llm.embedding_model(), LOCAL] if small else [LOCAL]


def embed_with(name: str, texts: list[str]) -> list[list[float]]:
    """One vector per text. A long text is embedded in chunks, and its vector is their average."""
    parts = [chunks(t) if name == LOCAL else [t] for t in texts]
    with trace.record("embedding", model=name) as event:
        event["items"] = len(texts)
        vectors = np.array(model_for(name).embed_documents([c for p in parts for c in p]), np.float32)
    out, at = [], 0
    for p in parts:
        mean = np.average(vectors[at : at + len(p)], axis=0, weights=[len(c) + 1 for c in p])
        out.append(mean / (np.linalg.norm(mean) + 1e-9))
        at += len(p)
    return np.array(out).tolist()


def embed(texts: list[str]) -> tuple[np.ndarray, str]:
    """Vectors and the model that made them. Falls back from Gemini to the local model."""
    error: Exception | None = None
    for name in choices(len(texts)):
        try:
            return np.array(embed_with(name, texts), np.float32), name
        except Exception as exc:
            log.warning("Embedding with %s failed: %s", name, exc)
            error = exc
    raise RuntimeError("No embedding model is available") from error


if __name__ == "__main__":
    LocalEmbeddings().embed_query("ready")
    print("The local embedding model is ready.")
