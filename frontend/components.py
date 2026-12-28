"""Shared parts of the Streamlit app: API calls, colours and chart layout."""

from __future__ import annotations

import os

import httpx
import streamlit as st

API = os.getenv("API_URL", "http://127.0.0.1:4000").rstrip("/") + "/api"
MOOD = {"negative": "#dc4a46", "neutral": "#a5acb8", "positive": "#2f9e62"}
BLUE = "#1d5fd1"
PHASE = {"Now": "#174ea6", "Next": "#5b8def", "Later": "#9dbcf5"}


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


def tidy(fig, height: int = 340):
    fig.update_layout(height=height, margin=dict(l=8, r=8, t=36, b=8), legend=dict(orientation="h", yanchor="bottom", y=1.01, x=0, title=None), bargap=0.25, hoverlabel=dict(align="left"))
    fig.update_yaxes(title=None)
    return fig
