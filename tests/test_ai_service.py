import base64
import io
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pandas as pd
import pytest
from docx import Document
from fastapi.testclient import TestClient

import ingestion
from agents import feedback_agent, llm, prioritization_agent, sentiment_agent, theme_agent
from agents.evidence import verify
from backend.main import app
from database import connection
from ingestion.rows import split_notes
from orchestration import graph
from preprocessing import cleaning, masking, normalization, validation
from rag import chunking, embeddings, retrieval, vector_store

client = TestClient(app, headers={"x-service-token": "local-dev-token"})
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
                body = {"candidates": [{"content": {"role": "model", "parts": [{"text": reply}]}, "finishReason": "STOP"}], "usageMetadata": {"promptTokenCount": 11, "candidatesTokenCount": 7, "totalTokenCount": 18}} if status == 200 else {"error": {"code": status, "message": reply, "status": "UNAVAILABLE" if status == 503 else "INVALID_ARGUMENT"}}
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
    vector_store.client.cache_clear()


@pytest.mark.parametrize("raw,hidden", [
    ("Write to a.b@mail.co.in", "a.b@"), ("Call +91 98765 43210", "98765"), ("ring 9876543210 now", "9876543210"),
    ("My name is Rahul Sharma", "Rahul"), ("my name is rahul and it broke", "rahul"), ("card 4111 1111 1111 1111", "4111"),
])
def test_personal_details_are_masked(raw, hidden):
    assert hidden not in masking.mask_pii(raw)[0]


@pytest.mark.parametrize("raw", ["order 4532 on 2026-11-02, version 4.2.1", "2 GB ram and 5000 mah", "Contact Support is slow"])
def test_ordinary_numbers_survive(raw):
    assert masking.mask_pii(raw) == (raw, 0)


def test_rejections_categories_and_language():
    assert [validation.reject_reason(t) for t in ("", "ok", "https://x.com/a", "aaaaaa", "free crypto here now", "Sync is broken")] == ["Empty", "Too short", "Only a link", "Not readable", "Spam", None]
    assert feedback_agent.categorise("Please add dark mode", "neutral") == "Feature Request"
    assert feedback_agent.categorise("The app crashes on login", "negative") == "Bug"
    assert feedback_agent.categorise("How do I export a report?", "neutral") == "Question"
    assert normalization.language("La aplicación es muy lento para cargar") == "es" and normalization.language("बहुत अच्छा फोन") == "hi"


def test_sarcasm_and_rating_mismatch_need_review():
    assert sentiment_agent.analyse("Great job breaking login again")["sentiment"] == "negative"
    assert sentiment_agent.analyse("I love it, excellent and easy", 1)["needsReview"]


def test_service_needs_its_token():
    assert TestClient(app).get("/health").status_code == 401


def test_invalid_citations_are_dropped_and_flagged(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    reply = {"title": "Dark mode", "problem": [{"text": "Users want dark mode", "citations": ["F-1", "F-99"]}], "goals": [{"text": "Less eye strain", "citations": []}],
             "requirements": [{"text": "Offer dark mode", "priority": "Must", "citations": ["F-99"]}, {"text": "Integrate payroll", "priority": "Must", "citations": ["F-1"]}],
             "stories": [{"title": "Night", "story": "As a user, I want dark mode, so that I can work at night", "criteria": [{"given": "a", "when": "b", "then": "c"}], "citations": ["F-2"]}]}
    monkeypatch.setattr(llm, "json_reply", lambda _p: reply)
    out = graph.write_prd(OPPORTUNITY, EVIDENCE, [])
    c = out["content"]
    assert out["mode"] == "gemini" and c["problem"][0]["citations"] == ["id1"]
    assert [r["status"] for r in c["requirements"]] == ["unsupported", "weak"]
    assert c["goals"][0]["status"] == "assumption"


def test_gemini_failure_is_retried_then_reported(gemini):
    gemini.answer = lambda _p: (503, "overloaded")
    out = graph.write_prd(OPPORTUNITY, EVIDENCE, [])
    assert len(gemini.calls) == 4 and out["mode"] == "offline" and "overloaded" in out["llmError"] and out["content"]["requirements"]


def test_gemini_reply_is_parsed(gemini):
    gemini.answer = lambda _p: (200, '{"ok": 1, "braces": "{x}"}')
    assert llm.json_reply('Return {"ok": 1} {unknown}') == {"ok": 1, "braces": "{x}"}
    gemini.answer = lambda _p: (200, "sorry")
    with pytest.raises(llm.LLMError):
        llm.json_reply("hi")


def test_theme_accuracy_on_demo_labels():
    from evaluation import evaluate
    labels = evaluate.load("data/tasklane_theme_labels.csv")
    result, plain = evaluate.score(labels), evaluate.score(labels, embeddings=False)
    assert result["precision"] >= 0.92 and result["placed"] >= 0.9 and result["precision"] > plain["precision"] >= 0.85


def test_small_or_wordless_input_does_not_crash():
    assert theme_agent.extract([], "pain_point")["groups"] == []
    theme_agent.extract([{"id": str(n), "text": "very good nice"} for n in range(6)], "pain_point")


def test_large_sets_use_the_local_model_and_are_still_named(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    monkeypatch.setenv("GEMINI_EMBED_MAX", "10")
    monkeypatch.setattr(llm, "embeddings", lambda: pytest.fail("embedded a large set with Gemini"))
    monkeypatch.setattr(llm, "json_reply", lambda _p: [{"group": 0, "name": "Video keeps buffering", "summary": "It stalls."}])
    out = graph.analyse(feedback(["constant buffering on video", "cannot cancel my subscription"] * 10))
    assert "Video keeps buffering" in [g["name"] for g in out["groups"]] and out["method"].endswith("named by Gemini") and out["embeddingModel"] == embeddings.LOCAL


def test_a_failed_gemini_embedding_uses_the_local_model(gemini):
    gemini.answer = lambda path: (503, "quota") if "embed" in path.lower() else (200, '[{"group": 0, "name": "Named", "summary": ""}]')
    out = graph.analyse(feedback(["constant buffering on video", "cannot cancel my subscription"] * 5), WS)
    assert out["llmError"] is None and "Named" in [g["name"] for g in out["groups"]] and out["embeddingModel"] == embeddings.LOCAL


def test_themes_survive_without_any_embedding_model(monkeypatch):
    def broken(*_a):
        raise RuntimeError("no model")

    monkeypatch.setattr(vector_store, "index", broken)
    out = graph.analyse(feedback(["constant buffering on video", "cannot cancel my subscription"] * 5), WS)
    assert out["groups"] and out["method"] == "TF-IDF + NMF"


def test_chroma_embeds_only_new_feedback_and_forgets_deleted(monkeypatch):
    items = feedback(["the app keeps freezing", "charged twice this month", "dark mode please"])
    vector_store.index(WS, items)
    seen, real = [], embeddings.LocalEmbeddings.embed_documents
    monkeypatch.setattr(embeddings.LocalEmbeddings, "embed_documents", lambda self, t: seen.extend(t) or real(self, t))
    v, _ = vector_store.index(WS, items[1:] + feedback(["export to excel is missing"], start=9))
    assert seen == ["export to excel is missing"] and v.shape == (3, 384)
    found = retrieval.search(WS, "I was billed two times", 5)
    assert found[0][0] == items[1]["id"] and items[0]["id"] not in [i for i, _s in found]
    assert retrieval.search("b" * 24, "I was billed two times") == []


def test_chat_finds_feedback_that_uses_other_words():
    items = feedback(["The app keeps freezing on my tablet", "Freezes every time I press play", "Charged twice this month"])
    graph.analyse(items, WS)
    out = graph.answer("Does the app hang?", items, [], [], "in this workspace", WS)
    assert out["enough"] and items[0]["id"] in [c for s in out["segments"] for c in s["citations"]]
    assert not graph.answer("What do customers say about cryptocurrency wallets?", items, [], [], "in this workspace", WS)["enough"]


def test_similar_looking_words_stay_apart():
    assert normalization.stem("ads") != normalization.stem("added") == normalization.stem("adding") and normalization.stem("crashes") == normalization.stem("crashing")


def test_severity_and_the_human_review_gate():
    assert prioritization_agent.severity_of(["I was charged twice", "refund me", "it crashes", "nice colour"])["level"] == "high"
    assert prioritization_agent.severity_of(["the font is small"] * 5)["level"] == "low"
    assert graph.write_prd(OPPORTUNITY, EVIDENCE, [], decision="Rejected")["content"] is None


def test_pandas_cleaning_handles_missing_values_and_repeats():
    df = cleaning.clean([{"text": t, "rating": r, "customerId": c} for t, r, c in [
        ("N/A", 5, "c1"), (None, None, None), ("Sync is broken again", "4", "c1"), ("Sync is broken again!", 99, "c1"), ("Sync is broken again", None, "c2")]])
    assert df["reject"].tolist()[:2] == ["Empty", "Empty"] and df["reject"].tolist()[3] == "Duplicate"
    assert df["reject"].isna().tolist() == [False, False, True, False, True]
    assert df["rating"].tolist()[2] == 4 and df["rating"].isna().tolist()[3]


def test_excel_word_and_pdf_files_become_rows():
    sheet = io.BytesIO()
    pd.DataFrame({"Review": ["Too slow", None], "Stars": [2, None]}).to_excel(sheet, index=False)
    assert ingestion.load("xlsx", sheet.getvalue()) == [{"Review": "Too slow", "Stars": "2"}]
    word, doc = io.BytesIO(), Document()
    for line in ("Asha: The export button is hidden.", "Ben: I could not find it either.", "Asha: Please add dark mode."):
        doc.add_paragraph(line)
    doc.save(word)
    assert ingestion.load("docx", word.getvalue())[0] == {"text": "The export button is hidden."}
    assert split_notes("- The sync is slow and\n  loses my work\n- Add a calendar") == [{"text": "The sync is slow and loses my work"}, {"text": "Add a calendar"}]
    r = client.post("/extract", json={"kind": "pdf", "data": base64.b64encode(b"not a pdf").decode()})
    assert r.status_code == 400 and "could not be read" in r.json()["detail"]


@pytest.mark.skipif(not connection.ready(), reason="PostgreSQL isn't running")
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
    check = lambda text, known="": verify(text, ["F-1"], evidence, known=known)["status"]
    assert check("Remind customers before the free trial ends") == "supported"
    assert check("Email customers 48 hours before the free trial ends") == "weak"
    assert check("Customers on a 7 day trial cannot cancel") == "supported"
    assert check("1,200 customers cannot cancel the trial", "1200 items") == "supported"


def test_database_counts_in_chat_keep_their_evidence(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "x")
    items = [{"id": f"id{n}", "ref": f"F-{n}", "text": "too many ads in every show", "sentiment": "negative", "customerId": f"c{n}"} for n in range(3)]
    monkeypatch.setattr(llm, "json_reply", lambda _p: {"enough": True, "segments": [
        {"text": "3 of 3 items mention ads, with 3 negative.", "citations": []}, {"text": "About 90 people left because of ads.", "citations": []}]})
    first, second = graph.answer("What do people say about ads?", items, [], [], "in this workspace")["segments"]
    assert first["status"] == "supported" and len(first["citations"]) == 3
    assert second["status"] == "unsupported"


def test_csv_json_and_text_files_become_rows():
    assert ingestion.load("csv", "Review,Rate,\nfine,5,x\nshort\n\"a, b\",1,y,extra\n".encode("utf-8-sig")) == [
        {"Review": "fine", "Rate": "5", "column 3": "x"}, {"Review": "short", "Rate": "", "column 3": ""}, {"Review": "a, b", "Rate": "1", "column 3": "y"}]
    assert ingestion.load("csv", "note\nN/A\ncafé".encode("cp1252"))[1]["note"] == "café"
    assert ingestion.load("json", b'{"items":[{"message":"hi there","n":1}]}') == [{"message": "hi there", "n": "1"}]
    assert ingestion.load("txt", b"- first note\n\n2. second note") == [{"text": "first note"}, {"text": "second note"}]
    with pytest.raises(ingestion.LoadError, match="CSV, JSON, TXT"):
        ingestion.load("exe", b"x")


def test_the_end_of_a_long_comment_still_counts():
    filler = "The weather was fine and we went for a walk in the park. " * 25
    parts = chunking.chunks(filler + "I was charged twice.")
    assert len(parts) > 2 and all(len(p.split()) <= 90 for p in parts) and " ".join(parts).split() == (filler + "I was charged twice.").split()
    asked, without, with_end = embeddings.embed_with(embeddings.LOCAL, ["charged twice for my subscription", filler, filler + "I was charged twice for my subscription. " * 12])
    near = lambda v: sum(x * y for x, y in zip(asked, v))
    assert near(with_end) > near(without) + 0.15


def candidate(n, score, effort=3, decision="Undecided", **extra):
    return {"itemId": f"{n:024x}", "name": f"Item {n}", "score": score, "effort": effort, "decision": decision, "mentions": 9, "customers": 7, **extra}


def test_roadmap_follows_decisions_then_score_and_fits_the_team():
    items = [candidate(1, 50), candidate(2, 90, decision="Rejected"), candidate(3, 10, decision="Approved"), candidate(4, 80, effort=8, trend="rising"), candidate(5, 5, effort=30), candidate(6, 1)]
    plan = graph.plan_roadmap(items, team=2)
    assert [int(p["itemId"], 16) for p in plan] == [3, 4, 1, 5, 6]
    assert [p["phase"] for p in plan] == ["Now", "Next", "Next", "Later", "Later"]
    assert plan[0]["reason"].startswith("Ranked ") and "rising" in plan[1]["reason"] and "week" not in plan[0]["reason"]
    assert graph.plan_roadmap([], 2) == []


FACTS = {"total": 200, "customers": 150, "sentiment": {"negative": 120, "neutral": 30, "positive": 50}, "themes": [{"name": "Dark mode", "mentions": 3, "customers": 2, "trend": "rising"}], "requests": [],
         "priorities": [{"name": "Dark mode", "score": 12.5, "decision": "Approved"}], "roadmap": [{"name": "Dark mode", "phase": "Now", "start": "2026-12-28", "end": "2027-01-08", "effortSet": False}], "warnings": []}
QUOTES = [{**e, "group": "Dark mode"} for e in EVIDENCE]


def test_offline_summary_uses_only_counted_facts():
    c = graph.write_summary(FACTS, QUOTES)["content"]
    assert "200 comments from 150 customers" in c["overview"][0]["text"] and "60% are negative" in c["overview"][0]["text"] and c["overview"][0]["status"] == "computed"
    assert c["problems"][0]["citations"] == ["id1", "id2", "id3"] and "Go ahead" in c["recommendations"][0]["text"] and "Now: Dark mode" in c["roadmap"][0]["text"] and "placeholder" in c["risks"][0]["text"]


def test_summary_flags_invented_numbers_and_records_tokens(gemini):
    reply = {"overview": [{"text": "60% of 200 comments are negative."}, {"text": "Revenue fell by 35%."}], "problems": [{"text": "Customers want dark mode at night", "citations": ["F-2", "F-77"]}],
             "requests": [], "recommendations": [{"text": "Approve the dark mode work."}, {"text": "Hire 9 people."}], "roadmap": [], "risks": []}
    gemini.answer = lambda _p: (200, json.dumps(reply))
    r = client.post("/summary", json={"facts": FACTS, "evidence": QUOTES})
    c = r.json()["content"]
    assert [x["status"] for x in c["overview"]] == ["computed", "unsupported"] and c["problems"][0]["citations"] == ["id2"]
    assert [x["status"] for x in c["recommendations"]] == ["assumption", "unsupported"]
    events = json.loads(r.headers["x-trace"])
    call = next(e for e in events if e["kind"] == "model")
    assert call["step"] == "draft_summary" and call["inputTokens"] == 11 and call["outputTokens"] == 7 and call["ok"] and [e["step"] for e in events if e["kind"] == "step"] == ["draft_summary", "check_summary"]


def test_failed_model_calls_are_recorded(gemini):
    gemini.answer = lambda path: (200, "[]") if "lite" in path else (503, "busy")
    r = client.post("/summary", json={"facts": FACTS, "evidence": QUOTES})
    calls = [e for e in json.loads(r.headers["x-trace"]) if e["kind"] == "model"]
    assert [e["ok"] for e in calls] == [False, True] and "busy" in calls[0]["error"] and r.json()["mode"] == "offline" and "required sections" in r.json()["llmError"]


def test_document_scores_catch_vague_and_uncited_drafts():
    from evaluation.documents import score_prds
    seen = {"id1": "Sync loses my checklist changes"}
    def prd(text, cites, then):
        return {"requirements": [{"text": text, "citations": cites, "status": "supported" if cites else "unsupported"}], "stories": [{"citations": cites, "status": "supported" if cites else "unsupported", "criteria": [{"given": "a list", "when": "it syncs", "then": then}]}]}
    good, bad = score_prds([prd("Sync keeps checklist changes", ["id1"], "all 3 edits are on both devices")], seen), score_prds([prd("Make the app good", [], "it works easily")] * 2, seen)
    assert good["specific"] == good["cited"] == good["criteria_without_vague_words"] == good["criteria_not_repeated"] == 1
    assert bad["specific"] == bad["cited"] == bad["criteria_without_vague_words"] == bad["criteria_not_repeated"] == 0
