"""Gemini over REST. Failures are retried, then raised so the caller can show them."""

from __future__ import annotations

import json
import os
import time

import httpx

BASE = "https://generativelanguage.googleapis.com/v1beta/models"


class LLMError(RuntimeError):
    pass


def configured() -> bool:
    return bool(os.getenv("GEMINI_API_KEY", "").strip())


def model() -> str:
    return os.getenv("GEMINI_MODEL", "gemini-3.8-flash")


def _post(path: str, body: dict) -> dict:
    last = "no response"
    for attempt in range(3):
        try:
            r = httpx.post(f"{BASE}/{path}", json=body, headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"].strip()}, timeout=60)
        except httpx.HTTPError as exc:
            last = type(exc).__name__
        else:
            if r.status_code == 200:
                return r.json()
            try:
                last = f"{r.status_code}: {r.json()['error']['message'][:200]}"
            except Exception:
                last = str(r.status_code)
            if r.status_code not in (429, 500, 502, 503, 504):
                break
        if attempt < 2:
            time.sleep(1.5 * 2**attempt)
    raise LLMError(f"Gemini request failed ({last})")


def embed(texts: list[str]) -> list[list[float]]:
    name = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
    out: list[list[float]] = []
    for i in range(0, len(texts), 100):
        reqs = [{"model": f"models/{name}", "content": {"parts": [{"text": t[:2000]}]}, "taskType": "CLUSTERING", "outputDimensionality": 768} for t in texts[i : i + 100]]
        data = _post(f"{name}:batchEmbedContents", {"requests": reqs})
        out += [e["values"] for e in data.get("embeddings", [])]
    if len(out) != len(texts):
        raise LLMError("Gemini returned too few embeddings")
    return out


def json_reply(prompt: str) -> object:
    data = _post(f"{model()}:generateContent", {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
    })
    try:
        return json.loads("".join(p.get("text", "") for p in data["candidates"][0]["content"]["parts"]))
    except (KeyError, IndexError, TypeError, ValueError) as exc:
        raise LLMError("Gemini returned an answer that could not be read") from exc
