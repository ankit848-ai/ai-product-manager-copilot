"""Report pages: overview, themes, priorities and roadmap, with Plotly charts."""

from __future__ import annotations

import pandas as pd
import plotly.express as px
import streamlit as st
from components import BLUE, MOOD, PHASE, tidy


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
    fig = px.bar(top, y="name", x="score", orientation="h", category_orders={"name": top["name"].tolist()}, hover_data=["reach", "impact", "confidence", "effort", "decision"], labels={"score": "Score", "name": ""}, color_discrete_sequence=[BLUE], text="score")
    st.plotly_chart(tidy(fig, 90 + 38 * len(top)), width="stretch")
    st.dataframe(df[["name", "score", "reach", "impact", "confidence", "effort", "decision", "reasoning"]].rename(columns=str.capitalize), hide_index=True, width="stretch")
    if r["prds"]:
        st.subheader("PRDs")
        st.dataframe(pd.DataFrame(r["prds"])[["title", "status", "version"]].rename(columns=str.capitalize), hide_index=True, width="stretch")


def roadmap(r: dict) -> None:
    df = pd.DataFrame(r["roadmap"])
    if df.empty:
        st.info("There is no roadmap yet. Make one on the Roadmap page of the main app.")
        return
    df["finish"] = pd.to_datetime(df["end"]) + pd.Timedelta(days=1)  # the last day is part of the work
    fig = px.timeline(df, x_start="start", x_end="finish", y="name", color="phase", color_discrete_map=PHASE, category_orders={"name": df["name"].tolist(), "phase": list(PHASE)}, hover_data={"finish": False, "start": True, "end": True, "decision": True}, labels={"name": "", "phase": "Period"})
    st.plotly_chart(tidy(fig, 90 + 38 * len(df)), width="stretch")
    st.dataframe(df[["name", "phase", "start", "end", "decision"]].rename(columns={"name": "Item", "phase": "Period", "start": "Start", "end": "End", "decision": "Decision"}), hide_index=True, width="stretch")
