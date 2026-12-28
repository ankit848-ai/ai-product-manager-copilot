"""Prism AI reports: a Streamlit view with Plotly charts, for people who want to read results rather than edit them.

It signs in through the Express API like the main app, so the same accounts, roles and workspace rules apply.
"""

from __future__ import annotations

import json

import pandas as pd
import streamlit as st
from components import ApiError, call
from dashboard import overview, priorities, roadmap, themes

st.set_page_config(page_title="Prism AI reports", page_icon="🔷", layout="wide")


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
    tabs = st.tabs(["Overview", "Themes", "Priorities", "Roadmap", "Upload", "Ask"])
    try:
        r = call("GET", f"/workspaces/{ws['id']}/report")
        for tab, view in zip(tabs, (overview, themes, priorities, roadmap)):
            with tab:
                view(r)
        st.sidebar.caption(f"PostgreSQL copy from {pd.Timestamp(r['syncedAt']).tz_convert('Asia/Kolkata'):%d %b %Y, %H:%M} IST")
    except ApiError as exc:
        with tabs[0]:
            st.error(str(exc))
    for tab, view in zip(tabs[4:], (upload, ask)):
        with tab:
            try:
                view(ws)
            except ApiError as exc:
                st.error(str(exc))


try:
    main()
except ApiError as exc:
    st.error(str(exc))
