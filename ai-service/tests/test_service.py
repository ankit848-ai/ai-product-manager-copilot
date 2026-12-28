import base64
import io
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pandas as pd
import pytest
from docx import Document
from fastapi.testclient import TestClient

from app import agents, chat, cleaning, documents, llm, loaders, main, sentiment, store, text, themes, vectors

client = TestClient(main.app, headers={"x-service-token": "local-dev-token"})
WS = "a" * 24
EVIDENCE = [{"id": f"id{n}", "ref": f"F-{n}", "text": t, "source": "App review"} for n, t in enumerate(["Please add dark mode for the board", "Dark mode please, my eyes hurt at night", "Need dark mode on mobile"], 1)]
OPPORTUNITY = {"name": "Dark mode", "kind": "feature_request", "mentions": 3, "uniqueCustomers": 2}


def feedback(texts, start=0, category="Complaint"):
    return [{"id": f"{n:024x}", "ref": f"F-{n}", "text": t, "sentiment": "negative", "category": category, "customerId": f"c{n}"} for n, t in enumerate(texts, start)]


class Gemini:
    """A stand-in for the Gemini API, so tests run the real LangChain client."""

    def __init__(self):
        self.calls, self.answer = [], lambda _path: (200, "{}")
        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers.get("content-length", 0)))
                fake.calls.append(self.path)
                status, reply = fake.answer(self.path)
                body = {"candidates": [{"content": {"role": "model", "parts": [{"text": reply}]}, "finishReason": "STOP"}]} if status == 200 else {"error": {"code": status, "message": reply, "status": "UNAVAILABLE" if status == 503 else "INVALID_ARGUMENT"}}
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *_a):
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


@pytest.fixture
def gemini(monkeypatch):
    fake = Gemini()
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    monkeypatch.setenv("GEMINI_BASE_URL", f"http://127.0.0.1:{fake.server.server_port}")
    yield fake
    fake.server.shutdown()


@pytest.fixture(autouse=True)
def offline(monkeypatch, tmp_path):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "local-dev-token")
    monkeypatch.setenv("CHROMA_PATH", str(tmp_path))
    vectors.client.cache_clear()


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


def test_gemini_failure_is_retried_then_reported(gemini):
    gemini.answer = lambda _p: (503, "overloaded")
    out = documents.generate(OPPORTUNITY, EVIDENCE, [])
    assert len(gemini.calls) == 4 and out["mode"] == "offline" and "overloaded" in out["llmError"] and out["content"]["requirements"]


def test_gemini_reply_is_parsed(gemini):
    gemini.answer = lambda _p: (200, '{"ok": 1, "braces": "{x}"}')
    assert llm.json_reply('Return {"ok": 1} {unknown}') == {"ok": 1, "braces": "{x}"}
    gemini.answer = lambda _p: (200, "sorry")
    with pytest.raises(llm.LLMError):
        llm.json_reply("hi")


def test_theme_accuracy_on_demo_labels():
    import evaluate
    labels = evaluate.load("../data/tasklane_theme_labels.csv")
    result, plain = evaluate.score(labels), evaluate.score(labels, embeddings=False)
    assert result["precision"] >= 0.92 and result["placed"] >= 0.9 and result["precision"] > plain["precision"] >= 0.85


def test_small_or_wordless_input_does_not_crash():
    assert themes.extract([], "pain_point")["groups"] == []
    themes.extract([{"id": str(n), "text": "very good nice"} for n in range(6)], "pain_point")


def test_large_sets_use_the_local_model_and_are_still_named(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    monkeypatch.setenv("GEMINI_EMBED_MAX", "10")
    monkeypatch.setattr(llm, "embeddings", lambda: pytest.fail("embedded a large set with Gemini"))
    monkeypatch.setattr(llm, "json_reply", lambda _p: [{"group": 0, "name": "Video keeps buffering", "summary": "It stalls."}])
    out = agents.analyse(feedback(["constant buffering on video", "cannot cancel my subscription"] * 10))
    assert "Video keeps buffering" in [g["name"] for g in out["groups"]] and out["method"].endswith("named by Gemini") and out["embeddingModel"] == vectors.LOCAL


def test_a_failed_gemini_embedding_uses_the_local_model(gemini):
    gemini.answer = lambda path: (503, "quota") if "embed" in path.lower() else (200, '[{"group": 0, "name": "Named", "summary": ""}]')
    out = agents.analyse(feedback(["constant buffering on video", "cannot cancel my subscription"] * 5), WS)
    assert out["llmError"] is None and "Named" in [g["name"] for g in out["groups"]] and out["embeddingModel"] == vectors.LOCAL


def test_themes_survive_without_any_embedding_model(monkeypatch):
    def broken(*_a):
        raise RuntimeError("no model")

    monkeypatch.setattr(vectors, "index", broken)
    out = agents.analyse(feedback(["constant buffering on video", "cannot cancel my subscription"] * 5), WS)
    assert out["groups"] and out["method"] == "TF-IDF + NMF"


def test_chroma_embeds_only_new_feedback_and_forgets_deleted(monkeypatch):
    items = feedback(["the app keeps freezing", "charged twice this month", "dark mode please"])
    vectors.index(WS, items)
    seen, real = [], vectors.LocalEmbeddings.embed_documents
    monkeypatch.setattr(vectors.LocalEmbeddings, "embed_documents", lambda self, t: seen.extend(t) or real(self, t))
    v, _ = vectors.index(WS, items[1:] + feedback(["export to excel is missing"], start=9))
    assert seen == ["export to excel is missing"] and v.shape == (3, 384)
    found = vectors.search(WS, "I was billed two times", 5)
    assert found[0][0] == items[1]["id"] and items[0]["id"] not in [i for i, _s in found]
    assert vectors.search("b" * 24, "I was billed two times") == []


def test_chat_finds_feedback_that_uses_other_words():
    items = feedback(["The app keeps freezing on my tablet", "Freezes every time I press play", "Charged twice this month"])
    agents.analyse(items, WS)
    out = chat.answer("Does the app hang?", items, [], [], "in this workspace", WS)
    assert out["enough"] and items[0]["id"] in [c for s in out["segments"] for c in s["citations"]]
    assert not chat.answer("What do customers say about cryptocurrency wallets?", items, [], [], "in this workspace", WS)["enough"]


def test_similar_looking_words_stay_apart():
    assert themes.stem("ads") != themes.stem("added") == themes.stem("adding") and themes.stem("crashes") == themes.stem("crashing")


def test_severity_and_the_human_review_gate():
    assert agents.severity_of(["I was charged twice", "refund me", "it crashes", "nice colour"])["level"] == "high"
    assert agents.severity_of(["the font is small"] * 5)["level"] == "low"
    assert documents.generate(OPPORTUNITY, EVIDENCE, [], decision="Rejected")["content"] is None


def test_pandas_cleaning_handles_missing_values_and_repeats():
    df = cleaning.clean([{"text": t, "rating": r, "customerId": c} for t, r, c in [
        ("N/A", 5, "c1"), (None, None, None), ("Sync is broken again", "4", "c1"), ("Sync is broken again!", 99, "c1"), ("Sync is broken again", None, "c2")]])
    assert df["reject"].tolist()[:2] == ["Empty", "Empty"] and df["reject"].tolist()[3] == "Duplicate"
    assert df["reject"].isna().tolist() == [False, False, True, False, True]
    assert df["rating"].tolist()[2] == 4 and df["rating"].isna().tolist()[3]


def test_excel_word_and_pdf_files_become_rows():
    sheet = io.BytesIO()
    pd.DataFrame({"Review": ["Too slow", None], "Stars": [2, None]}).to_excel(sheet, index=False)
    assert loaders.load("xlsx", sheet.getvalue()) == [{"Review": "Too slow", "Stars": "2"}]
    word, doc = io.BytesIO(), Document()
    for line in ("Asha: The export button is hidden.", "Ben: I could not find it either.", "Asha: Please add dark mode."):
        doc.add_paragraph(line)
    doc.save(word)
    assert loaders.load("docx", word.getvalue())[0] == {"text": "The export button is hidden."}
    assert loaders.split_notes("- The sync is slow and\n  loses my work\n- Add a calendar") == [{"text": "The sync is slow and loses my work"}, {"text": "Add a calendar"}]
    r = client.post("/extract", json={"kind": "pdf", "data": base64.b64encode(b"not a pdf").decode()})
    assert r.status_code == 400 and "could not be read" in r.json()["detail"]


@pytest.mark.skipif(not store.ready(), reason="PostgreSQL isn't running")
def test_reports_come_from_postgres_and_stay_inside_the_workspace():
    row = {"ref": "F-1", "text": "slow", "source": "App", "customer_id": "c1", "category": "Bug", "sentiment": "negative", "rating": 2, "day": "2026-12-01"}
    for ws, n in (("c" * 24, 2), ("d" * 24, 1)):
        for _ in range(2):  # saving twice replaces, never doubles
            assert client.put(f"/report/{ws}", json={"name": "Test", "feedback": [{**row, "id": f"{ws[:20]}{i:04d}"} for i in range(n)]}).status_code == 200
    r = client.get(f"/report/{'c' * 24}").json()
    assert r["total"] == 2 and r["customers"] == 1 and r["rating"] == 2.0 and r["cube"][0]["items"] == 2 and r["cube"][0]["week"] == "2026-11-30"
    assert client.get(f"/report/{'e' * 24}").status_code == 503


def test_a_busy_model_falls_back_to_the_backup(gemini):
    gemini.answer = lambda path: (200, "[]") if "lite" in path else (503, "busy")
    assert llm.json_reply("hi") == [] and "lite" in gemini.calls[-1] and len(gemini.calls) == 2


def test_a_wrong_key_is_reported_without_trying_the_backup(gemini):
    gemini.answer = lambda _p: (400, "API key not valid")
    with pytest.raises(llm.LLMError, match="API key not valid"):
        llm.json_reply("hi")
    assert len(gemini.calls) == 1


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
