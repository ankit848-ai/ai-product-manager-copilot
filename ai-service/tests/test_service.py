import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app import chat, documents, llm, main, sentiment, text, themes

client = TestClient(main.app, headers={"x-service-token": "local-dev-token"})
EVIDENCE = [{"id": f"id{n}", "ref": f"F-{n}", "text": t, "source": "App review"} for n, t in enumerate(["Please add dark mode for the board", "Dark mode please, my eyes hurt at night", "Need dark mode on mobile"], 1)]
OPPORTUNITY = {"name": "Dark mode", "kind": "feature_request", "mentions": 3, "uniqueCustomers": 2}


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "local-dev-token")
    monkeypatch.setattr(llm.time, "sleep", lambda _s: None)


@pytest.mark.parametrize("raw,hidden", [
    ("Write to a.b@mail.co.in", "a.b@"), ("Call +91 98765 43210", "98765"), ("ring 9876543210 now", "9876543210"),
    ("My name is Rahul Sharma", "Rahul"), ("my name is rahul and it broke", "rahul"), ("card 4111 1111 1111 1111", "4111"),
])
def test_personal_details_are_masked(raw, hidden):
    assert hidden not in text.mask_pii(raw)[0]


@pytest.mark.parametrize("raw", ["order 4532 on 2026-11-02, version 4.2.1", "2 GB ram and 5000 mah", "Contact Support is slow"])
def test_ordinary_numbers_survive(raw):
    assert text.mask_pii(raw) == (raw, 0)


def test_rejections_categories_and_language():
    assert [text.reject_reason(t) for t in ("", "ok", "https://x.com/a", "aaaaaa", "free crypto here now", "Sync is broken")] == ["Empty", "Too short", "Only a link", "Not readable", "Spam", None]
    assert text.categorise("Please add dark mode", "neutral") == "Feature Request"
    assert text.categorise("The app crashes on login", "negative") == "Bug"
    assert text.categorise("How do I export a report?", "neutral") == "Question"
    assert text.language("La aplicación es muy lento para cargar") == "es" and text.language("बहुत अच्छा फोन") == "hi"


def test_sarcasm_and_rating_mismatch_need_review():
    assert sentiment.analyse("Great job breaking login again")["sentiment"] == "negative"
    assert sentiment.analyse("I love it, excellent and easy", 1)["needsReview"]


def test_service_needs_its_token():
    assert TestClient(main.app).get("/health").status_code == 401


def test_invalid_citations_are_dropped_and_flagged(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    reply = {"title": "Dark mode", "problem": [{"text": "Users want dark mode", "citations": ["F-1", "F-99"]}], "goals": [{"text": "Less eye strain", "citations": []}],
             "requirements": [{"text": "Offer dark mode", "priority": "Must", "citations": ["F-99"]}, {"text": "Integrate payroll", "priority": "Must", "citations": ["F-1"]}],
             "stories": [{"title": "Night", "story": "As a user, I want dark mode, so that I can work at night", "criteria": [{"given": "a", "when": "b", "then": "c"}], "citations": ["F-2"]}]}
    monkeypatch.setattr(llm, "json_reply", lambda _p: reply)
    out = documents.generate(OPPORTUNITY, EVIDENCE, [])
    c = out["content"]
    assert out["mode"] == "gemini" and c["problem"][0]["citations"] == ["id1"]
    assert [r["status"] for r in c["requirements"]] == ["unsupported", "weak"]
    assert c["goals"][0]["status"] == "assumption"


def test_gemini_failure_is_retried_then_reported(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    calls = []

    def post(*_a, **_k):
        calls.append(1)
        return httpx.Response(503, json={"error": {"message": "overloaded"}})

    monkeypatch.setattr(llm.httpx, "post", post)
    out = documents.generate(OPPORTUNITY, EVIDENCE, [])
    assert len(calls) == 4 and out["mode"] == "offline" and "overloaded" in out["llmError"] and out["content"]["requirements"]


def test_gemini_reply_is_parsed(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    body = {"candidates": [{"content": {"parts": [{"text": json.dumps({"ok": 1})}]}}]}
    monkeypatch.setattr(llm.httpx, "post", lambda *_a, **_k: httpx.Response(200, json=body))
    assert llm.json_reply("hi") == {"ok": 1}


def test_theme_accuracy_on_demo_labels():
    import evaluate
    result = evaluate.score(evaluate.load("../data/tasklane_theme_labels.csv"))
    assert result["precision"] >= 0.85 and result["placed"] >= 0.9


def test_small_or_wordless_input_does_not_crash():
    assert themes.extract([], "pain_point")["groups"] == []
    themes.extract([{"id": str(n), "text": "very good nice"} for n in range(6)], "pain_point")


def test_large_sets_skip_embeddings_but_are_still_named(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    monkeypatch.setenv("GEMINI_EMBED_MAX", "10")
    monkeypatch.setattr(llm, "embed", lambda _t: pytest.fail("embedded a large set"))
    monkeypatch.setattr(llm, "json_reply", lambda _p: [{"group": 0, "name": "Video keeps buffering", "summary": "It stalls."}])
    items = [{"id": f"{n}", "text": t} for n, t in enumerate(["constant buffering on video", "cannot cancel my subscription"] * 10)]
    out = themes.extract(items, "pain_point")
    assert "Video keeps buffering" in [g["name"] for g in out["groups"]] and out["method"].endswith("named by Gemini")


def test_a_failed_embedding_still_gets_names(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")

    def quota(_t):
        raise llm.LLMError("429")

    monkeypatch.setattr(llm, "embed", quota)
    monkeypatch.setattr(llm, "json_reply", lambda _p: [{"group": 0, "name": "Named", "summary": ""}])
    out = themes.extract([{"id": f"{n}", "text": t} for n, t in enumerate(["constant buffering on video", "cannot cancel my subscription"] * 5)], "pain_point")
    assert out["llmError"] is None and "Named" in [g["name"] for g in out["groups"]]


def test_a_busy_model_falls_back_to_the_backup(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    used = []

    def post(url, **_k):
        used.append(url)
        ok = {"candidates": [{"content": {"parts": [{"text": "[]"}]}}]}
        return httpx.Response(200, json=ok) if "lite" in url else httpx.Response(503, json={"error": {"message": "busy"}})

    monkeypatch.setattr(llm.httpx, "post", post)
    assert llm.json_reply("hi") == [] and "lite" in used[-1] and len(used) == 2


def test_numbers_must_come_from_the_evidence():
    evidence = {"F-1": {"id": "id1", "text": "I had a 7 day free trial and could not cancel it"}}
    check = lambda text, known="": documents.verify(text, ["F-1"], evidence, known=known)["status"]
    assert check("Remind customers before the free trial ends") == "supported"
    assert check("Email customers 48 hours before the free trial ends") == "weak"
    assert check("Customers on a 7 day trial cannot cancel") == "supported"
    assert check("1,200 customers cannot cancel the trial", "1200 items") == "supported"


def test_database_counts_in_chat_keep_their_evidence(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    items = [{"id": f"id{n}", "ref": f"F-{n}", "text": "too many ads in every show", "sentiment": "negative", "customerId": f"c{n}"} for n in range(3)]
    monkeypatch.setattr(llm, "json_reply", lambda _p: {"enough": True, "segments": [
        {"text": "3 of 3 items mention ads, with 3 negative.", "citations": []}, {"text": "About 90 people left because of ads.", "citations": []}]})
    first, second = chat.answer("What do people say about ads?", items, [], [], "in this workspace")["segments"]
    assert first["status"] == "supported" and len(first["citations"]) == 3
    assert second["status"] == "unsupported"
