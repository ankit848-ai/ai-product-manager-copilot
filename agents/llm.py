"""Gemini through LangChain. Failures are retried, then raised so the caller can show them."""

from __future__ import annotations

import os
import re

from langchain_core.embeddings import Embeddings
from langchain_core.output_parsers import JsonOutputParser
from langchain_core.prompts import ChatPromptTemplate
from langchain_google_genai import ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings

from orchestration import trace

BUSY = re.compile(r"\b(429|50[0234]|RESOURCE_EXHAUSTED|UNAVAILABLE)\b|timed? ?out|Timeout|Connect", re.I)


class LLMError(RuntimeError):
    pass


def configured() -> bool:
    return bool(os.getenv("GEMINI_API_KEY", "").strip())


def model() -> str:
    return os.getenv("GEMINI_MODEL") or "gemini-3.8-flash"


def embedding_model() -> str:
    return os.getenv("GEMINI_EMBEDDING_MODEL") or "gemini-embedding-001"


def _shared() -> dict:
    base = os.getenv("GEMINI_BASE_URL")
    return {"google_api_key": os.environ["GEMINI_API_KEY"].strip(), **({"base_url": base} if base else {})}


def _chat(name: str, timeout: int, retries: int) -> ChatGoogleGenerativeAI:
    # These are short writing tasks, so long reasoning only adds waiting time.
    return ChatGoogleGenerativeAI(model=name, timeout=timeout, max_retries=retries, response_mime_type="application/json", thinking_level=os.getenv("GEMINI_THINKING") or "low", **_shared())


def embeddings() -> Embeddings:
    return GoogleGenerativeAIEmbeddings(model=embedding_model(), task_type="SEMANTIC_SIMILARITY", output_dimensionality=768, **_shared())


def json_reply(prompt: str) -> object:
    """Ask the main model, then the lighter backup model if the main one is busy or out of quota."""
    template = ChatPromptTemplate.from_messages([("human", "{prompt}")])
    backup = os.getenv("GEMINI_BACKUP_MODEL", "gemini-3.5-flash-lite").strip()
    plan = [(model(), 25, 1), (backup, 60, 3)] if backup else [(model(), 60, 3)]
    for n, (name, timeout, retries) in enumerate(plan):
        try:
            with trace.record("model", model=name) as event:
                reply = (template | _chat(name, timeout, retries)).invoke({"prompt": prompt})
                used = getattr(reply, "usage_metadata", None) or {}
                event.update(inputTokens=used.get("input_tokens", 0), outputTokens=used.get("output_tokens", 0))
        except Exception as exc:
            if n + 1 < len(plan) and BUSY.search(f"{type(exc).__name__} {exc}"):
                continue
            raise LLMError(f"Gemini request failed ({str(exc)[:200] or type(exc).__name__})") from exc
        try:
            return JsonOutputParser().invoke(reply)
        except Exception as exc:
            raise LLMError("Gemini returned an answer that could not be read") from exc
    raise LLMError("Gemini request failed")
