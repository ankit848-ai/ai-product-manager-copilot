import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { plural, type Feedback } from "../api.ts";
import { FixLabels, Head, Loading, Problem, Quote, useLoad, useWs } from "../ui.tsx";

export function FeedbackPage() {
  const { url, canEdit } = useWs(), [params, setParams] = useSearchParams(), [text, setText] = useState(params.get("q") ?? "");
  const page = Number(params.get("page") ?? 1), { data, error, reload } = useLoad<{ total: number; pages: number; items: Feedback[] }>(`${url}/feedback?${params}`);
  const set = (k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); if (k !== "page") n.delete("page"); return n; });
  useEffect(() => { const t = setTimeout(() => text !== (params.get("q") ?? "") && set("q", text), 300); return () => clearTimeout(t); }, [text]);
  return <><Head title="Feedback">Every item that passed cleaning. If a label is wrong, fix it here and run the analysis again.</Head>
    <div className="filters"><label>Search<input type="search" value={text} placeholder="Words or a code like F-12" onChange={(e) => setText(e.target.value)} /></label><label>Sentiment<select value={params.get("sentiment") ?? ""} onChange={(e) => set("sentiment", e.target.value)}><option value="">Any</option><option value="negative">Negative</option><option value="neutral">Neutral</option><option value="positive">Positive</option></select></label><label>Type<select value={params.get("category") ?? ""} onChange={(e) => set("category", e.target.value)}><option value="">Any</option>{["Bug", "Feature Request", "Complaint", "Praise", "Question"].map((c) => <option key={c}>{c}</option>)}</select></label><label className="check"><input type="checkbox" checked={!!params.get("review")} onChange={(e) => set("review", e.target.checked ? "1" : "")} />Labels to check</label>{params.get("source") && <button className="ghost" onClick={() => set("source", "")}>Source: {params.get("source")} ✕</button>}</div>
    <Problem text={error} />{!data && !error && <Loading />}
    {data && <><p className="quiet">{plural(data.total, "item")}</p><ul className="quotes wide">{data.items.map((f) => <Quote key={f._id} f={f}>{canEdit && (f.needsReview ? <FixLabels f={f} onDone={reload} /> : <details><summary>Change labels</summary><FixLabels f={f} onDone={reload} /></details>)}</Quote>)}</ul>{data.pages > 1 && <div className="pager"><button className="ghost" disabled={page <= 1} onClick={() => set("page", String(page - 1))}>Previous</button><span>Page {page} of {data.pages}</span><button className="ghost" disabled={page >= data.pages} onClick={() => set("page", String(page + 1))}>Next</button></div>}</>}
  </>;
}
