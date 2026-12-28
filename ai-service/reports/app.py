"""Prism AI reports: a Streamlit view with Plotly charts, for people who want to read results rather than edit them.

It signs in through the Express API like the main app, so the same accounts, roles and workspace rules apply.
"""

from __future__ import annotations

import os

import httpx
import pandas as pd
import plotly.express as px
import streamlit as st

API = os.getenv("API_URL", "http://127.0.0.1:4000").rstrip("/") + "/api"
MOOD = {"negative": "#e34948", "neutral": "#8d8aa5", "positive": "#2a78d6"}
INDIGO = "#4a3aa7"
st.set_page_config(page_title="Prism AI reports", page_icon="🔷", layout="wide")


class ApiError(RuntimeError):
    pass


def call(method: str, path: str, **kw):
    token = st.session_state.get("token")
    try:
        r = httpx.request(method, API + path, headers={"authorization": f"Bearer {token}"} if token else {}, timeout=120, **kw)
    except httpx.HTTPError as exc:
        raise ApiError("The Prism AI server isn't running. Start it with npm run dev.") from exc
    if r.status_code == 401 and token:
        st.session_state.clear()
        st.rerun()
    if r.is_error:
        raise ApiError(r.json().get("error", "The request failed.") if "json" in r.headers.get("content-type", "") else "The request failed.")
    return r.json()


def sign_in() -> None:
    st.title("Prism AI reports")
    st.write("Sign in with your Prism AI account.")
    with st.form("sign_in"):
        email, password = st.text_input("Email"), st.text_input("Password", type="password")
        if st.form_submit_button("Sign in", type="primary"):
            try:
                st.session_state["token"] = call("POST", "/auth/login", json={"email": email, "password": password})["token"]
                st.rerun()
            except ApiError as exc:
                st.error(str(exc))


def tidy(fig, height: int = 340):
    fig.update_layout(height=height, margin=dict(l=8, r=8, t=36, b=8), legend=dict(orientation="h", yanchor="bottom", y=1.01, x=0, title=None), bargap=0.25, hoverlabel=dict(align="left"))
    fig.update_yaxes(title=None)
    return fig


def overview(r: dict) -> None:
    cube = pd.DataFrame(r["cube"], columns=["week", "source", "category", "sentiment", "items"])
    left, right = st.columns(2)
    source = left.multiselect("Source", sorted(cube["source"].dropna().unique()), placeholder="All sources")
    kind = right.multiselect("Type", sorted(cube["category"].unique()), placeholder="All types")
    if source:
        cube = cube[cube["source"].isin(source)]
    if kind:
        cube = cube[cube["category"].isin(kind)]
    total = int(cube["items"].sum())
    if not total:
        st.info("No feedback matches these filters.")
        return
    share = cube.groupby("sentiment")["items"].sum() / total
    cards = st.columns(4)
    cards[0].metric("Feedback items", f"{total:,}")
    cards[1].metric("Customers in the workspace", f"{r['customers']:,}" if r["customers"] else "Unknown")
    cards[2].metric("Negative", f"{share.get('negative', 0):.0%}")
    cards[3].metric("Average rating", f"{r['rating']} of 5" if r["rating"] else "Not in the data")
    weekly = cube.dropna(subset=["week"]).groupby(["week", "sentiment"], as_index=False)["items"].sum()
    if len(weekly):
        st.subheader("Feedback per week")
        fig = px.bar(weekly, x="week", y="items", color="sentiment", color_discrete_map=MOOD, category_orders={"sentiment": list(MOOD)}, labels={"week": "Week starting", "items": "Items", "sentiment": "Sentiment"})
        st.plotly_chart(tidy(fig), width="stretch")
    st.subheader("Type of feedback")
    types = cube.groupby(["category", "sentiment"], as_index=False)["items"].sum()
    order = types.groupby("category")["items"].sum().sort_values().index.tolist()
    fig = px.bar(types, y="category", x="items", color="sentiment", orientation="h", color_discrete_map=MOOD, category_orders={"category": order[::-1], "sentiment": list(MOOD)}, labels={"items": "Items", "category": "", "sentiment": "Sentiment"})
    st.plotly_chart(tidy(fig, 300), width="stretch")


def themes(r: dict) -> None:
    df = pd.DataFrame(r["themes"])
    if df.empty:
        st.info("No themes yet. Import feedback first.")
        return
    kind = st.radio("Show", ["Pain points", "Feature requests"], horizontal=True, label_visibility="collapsed")
    df = df[df["kind"] == ("pain_point" if kind == "Pain points" else "feature_request")].head(12)
    if df.empty:
        st.info("Nothing here yet.")
        return
    long = df.melt(id_vars=["name"], value_vars=list(MOOD), var_name="sentiment", value_name="items")
    fig = px.bar(long, y="name", x="items", color="sentiment", orientation="h", color_discrete_map=MOOD, category_orders={"name": df["name"].tolist(), "sentiment": list(MOOD)}, labels={"items": "Items", "name": "", "sentiment": "Sentiment"})
    st.plotly_chart(tidy(fig, 90 + 38 * len(df)), width="stretch")
    st.dataframe(df[["name", "mentions", "customers", "trend"]].rename(columns={"name": "Theme", "mentions": "Items", "customers": "Different customers", "trend": "Trend"}), hide_index=True, width="stretch")


def priorities(r: dict) -> None:
    df = pd.DataFrame(r["priorities"])
    if df.empty:
        st.info("Nothing is ranked yet.")
        return
    st.write(f"Ranked with {df['framework'].iloc[0]}. Change the numbers or the decision in the main app.")
    top = df.head(12)
    fig = px.bar(top, y="name", x="score", orientation="h", category_orders={"name": top["name"].tolist()}, hover_data=["reach", "impact", "confidence", "effort", "decision"], labels={"score": "Score", "name": ""}, color_discrete_sequence=[INDIGO], text="score")
    st.plotly_chart(tidy(fig, 90 + 38 * len(top)), width="stretch")
    st.dataframe(df[["name", "score", "reach", "impact", "confidence", "effort", "decision", "reasoning"]].rename(columns=str.capitalize), hide_index=True, width="stretch")
    if r["prds"]:
        st.subheader("PRDs")
        st.dataframe(pd.DataFrame(r["prds"])[["title", "status", "version"]].rename(columns=str.capitalize), hide_index=True, width="stretch")


def upload(ws: dict) -> None:
    if ws["role"] == "Viewer":
        st.info("Only PMs and admins can import.")
        return
    file = st.file_uploader("CSV, JSON, TXT, Excel, PDF or Word file", type=["csv", "json", "txt", "xlsx", "pdf", "docx"])
    if not file:
        return
    files = {"file": (file.name, file.getvalue())}
    p = call("POST", f"/workspaces/{ws['id']}/imports/preview", files=files)
    st.write(f"{p['total']:,} rows. The feedback text is in the column **{p['mapping']['text']}**.")
    st.dataframe(pd.DataFrame(p["sample"]), hide_index=True, width="stretch")
    if st.button("Import", type="primary"):
        import json

        call("POST", f"/workspaces/{ws['id']}/imports", files=files, data={"mapping": json.dumps(p["mapping"]), "source": "Upload"})
        st.success("The import has started. Refresh the report in a minute.")


def ask(ws: dict) -> None:
    question = st.chat_input("Ask about the feedback")
    if question:
        with st.spinner("Reading the feedback"):
            st.session_state.setdefault("chat", []).append(call("POST", f"/workspaces/{ws['id']}/chat", json={"question": question}))
    if not st.session_state.get("chat"):
        st.write("Try “What are users complaining about most?”")
    for turn in reversed(st.session_state.get("chat", [])):
        with st.chat_message("user"):
            st.write(turn["question"])
        with st.chat_message("assistant"):
            a = turn["answer"]
            for s in a["segments"]:
                refs = " ".join(f"`{a.get('refs', {}).get(c, '')}`" for c in s["citations"][:5])
                st.markdown(s["text"].replace("$", "\\$") + (f"  {refs}" if refs else ""))


def main() -> None:
    if "token" not in st.session_state:
        return sign_in()
    spaces = call("GET", "/workspaces")
    with st.sidebar:
        st.header("Prism AI reports")
        if spaces:
            ws = st.selectbox("Workspace", spaces, format_func=lambda w: w["name"], on_change=lambda: st.session_state.pop("chat", None))
            st.button("Refresh")
        if st.button("Sign out"):
            st.session_state.clear()
            st.rerun()
    if not spaces:
        return st.info("You have no workspace yet. Create one in the main app.")
    st.title(ws["name"])
    tabs = st.tabs(["Overview", "Themes", "Priorities", "Upload", "Ask"])
    try:
        r = call("GET", f"/workspaces/{ws['id']}/report")
        for tab, view in zip(tabs, (overview, themes, priorities)):
            with tab:
                view(r)
        st.sidebar.caption(f"PostgreSQL copy from {pd.Timestamp(r['syncedAt']).tz_convert('Asia/Kolkata'):%d %b %Y, %H:%M} IST")
    except ApiError as exc:
        with tabs[0]:
            st.error(str(exc))
    for tab, view in zip(tabs[3:], (upload, ask)):
        with tab:
            try:
                view(ws)
            except ApiError as exc:
                st.error(str(exc))


try:
    main()
except ApiError as exc:
    st.error(str(exc))
