"""MCP server, so Claude Desktop and other MCP clients can use a Prism AI workspace.

It signs in as a normal user, so roles and workspace isolation still apply. Set PRISM_EMAIL, PRISM_PASSWORD and PRISM_WORKSPACE (a name).
save_prd is the only tool that writes. It makes a draft, which a person still has to approve in the app.
"""

from __future__ import annotations

import os

import httpx
from mcp.server.fastmcp import FastMCP

server = FastMCP("prism-ai")
_session: dict = {}


def api(method: str, path: str, **kw):
    base = os.getenv("API_URL", "http://127.0.0.1:4000").rstrip("/") + "/api"
    with httpx.Client(base_url=base, timeout=120) as http:
        for attempt in range(2):
            if "token" not in _session:
                r = http.post("/auth/login", json={"email": os.environ["PRISM_EMAIL"], "password": os.environ["PRISM_PASSWORD"]})
                if r.is_error:
                    raise RuntimeError(r.json().get("error", "Sign-in failed."))
                _session["token"] = r.json()["token"]
            head = {"authorization": f"Bearer {_session['token']}"}
            if "ws" not in _session:
                spaces, wanted = http.get("/workspaces", headers=head).json(), os.getenv("PRISM_WORKSPACE", "").strip().lower()
                match = [w for w in spaces if not wanted or w["name"].lower() == wanted]
                if not match:
                    raise RuntimeError("No workspace has that name. Check PRISM_WORKSPACE.")
                _session["ws"] = match[0]["id"]
            r = http.request(method, f"/workspaces/{_session['ws']}{path}", headers=head, **kw)
            if r.status_code == 401 and attempt == 0:  # sessions last 12 hours
                _session.clear()
                continue
            if r.is_error:
                raise RuntimeError(r.json().get("error", "The request failed."))
            return r.json()


@server.tool()
def search_feedback(query: str, limit: int = 10) -> list[dict]:
    """Find customer feedback by meaning. Personal details are already masked."""
    return [{"ref": f["ref"], "text": f["rawText"], "sentiment": f["sentiment"], "type": f["category"], "score": f["score"]} for f in api("GET", "/search", params={"q": query})[:limit]]


@server.tool()
def get_product_metrics() -> dict:
    """Totals, main themes and imported usage metrics for the workspace."""
    r = api("GET", "/report")
    return {k: r[k] for k in ("name", "total", "customers", "rating", "metrics")} | {"themes": [{k: t[k] for k in ("name", "kind", "mentions", "customers", "trend")} for t in r["themes"]]}


@server.tool()
def get_priorities() -> list[dict]:
    """The ranked opportunities, with the reasoning and the PM's decision."""
    return [{"itemId": p["itemId"], "name": p["name"], "score": p["score"], "formula": p["formula"], "reasoning": p["reasoning"], "decision": p["decision"]} for p in api("GET", "/priorities")["items"]]


@server.tool()
def get_roadmap() -> dict:
    """The roadmap in order, with the period, dates and reason for each item, and anything that needs attention."""
    r = api("GET", "/roadmap")
    return {"warnings": r["warnings"], "items": [{"name": i["name"], "phase": i["phase"], "start": i["start"][:10], "end": i["end"][:10], "effort": i["effort"], "decision": i["decision"], "reason": i["reason"]} for i in r["items"]]}


@server.tool()
def save_prd(item_id: str, instructions: str = "") -> dict:
    """Write and save a draft PRD for one item from get_priorities. A person must approve it in the app."""
    doc = api("GET", f"/documents/{api('POST', '/documents', json={'itemId': item_id, 'instructions': instructions})['id']}")
    return {"title": doc["title"], "status": doc["status"], "requirements": [{"text": q["text"], "evidence": [doc["refs"].get(c) for c in q["citations"]], "check": q["status"]} for q in doc["content"]["requirements"]]}


if __name__ == "__main__":
    server.run()
