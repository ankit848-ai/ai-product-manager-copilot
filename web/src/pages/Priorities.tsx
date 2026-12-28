import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { day, patch, post, put, reach, type Framework, type Inputs, type Priority } from "../api.ts";
import { Empty, EvidenceButton, Head, Loading, Problem, useAction, useLoad, useWs } from "../ui.tsx";

type Data = { framework: Framework; weights: Inputs; items: Priority[] };
const ABOUT: Record<Framework, string> = { RICE: "Reach × impact × confidence ÷ effort. Good when reach differs a lot.", "Impact vs Effort": "Impact ÷ effort. Good for finding quick wins.", Custom: "Your own weights for each input, scored out of 100." };
const HELP: Record<keyof Inputs, [string, string, number, number, number]> = { reach: ["Reach", "customers", 0, 1e7, 1], impact: ["Impact", "0.25 to 3", 0.25, 3, 0.25], confidence: ["Confidence", "%", 10, 100, 5], effort: ["Effort", "person-weeks", 0.25, 200, 0.25] };
export function PrioritiesPage() {
  const { url, canEdit } = useWs(), { data, error, setData } = useLoad<Data>(`${url}/priorities`), act = useAction(), [open, setOpen] = useState<string | null>(null), [weights, setWeights] = useState<Inputs | null>(null);
  useEffect(() => { if (data) setWeights((w) => w ?? data.weights); }, [data]);
  if (!data) return error ? <Problem text={error} /> : <Loading />;
  const apply = (framework: Framework, w?: Inputs) => act.run("framework", async () => { const r = await put<{ items: Priority[] }>(`${url}/priorities/framework`, { framework, ...(w && { weights: w }) }); setData({ framework, weights: w ?? data.weights, items: r.items }); });
  const max = Math.max(...data.items.map((i) => i.score), 0.01);
  return <><Head title="Priorities">The most important problem is at the top. Open one to approve it or write its PRD.</Head>
    <details className="more"><summary>Scoring method: {data.framework}</summary><fieldset className="frameworks" disabled={!canEdit || !!act.busy}><legend>How should the score be calculated?</legend>{(Object.keys(ABOUT) as Framework[]).map((f) => <label key={f} className={data.framework === f ? "on" : ""}><input type="radio" name="framework" checked={data.framework === f} onChange={() => apply(f)} /><b>{f}</b><span>{ABOUT[f]}</span></label>)}</fieldset>
    {data.framework === "Custom" && weights && <div className="weights">{(Object.keys(HELP) as (keyof Inputs)[]).map((k) => <label key={k}>{k === "effort" ? "Low effort" : HELP[k][0]} <output>{weights[k]}</output><input type="range" min={0} max={100} step={5} value={weights[k]} disabled={!canEdit} onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} onPointerUp={() => apply("Custom", weights)} onKeyUp={() => apply("Custom", weights)} /></label>)}</div>}</details>
    <Problem text={act.error} />{!data.items.length && <Empty title="Nothing to rank yet"><p>Import feedback first. Each theme and feature request then appears here.</p></Empty>}
    <ol className="priorities">{data.items.map((p, n) => <li key={p.itemId} className={`panel ${p.decision.toLowerCase()}`}><div className="prow"><span className="rank">{n + 1}</span><div><h2>{p.name}</h2><p className="quiet">{p.kind === "pain_point" ? "Problem" : "Feature request"}, {reach(p)}</p></div><div className="score"><b>{p.score}</b><i><i style={{ width: `${Math.max(2, (100 * p.score) / max)}%` }} /></i></div>{p.decision !== "Undecided" && <span className={`decision ${p.decision.toLowerCase()}`}>{p.decision}</span>}<button className="ghost" aria-expanded={open === p.itemId} onClick={() => setOpen(open === p.itemId ? null : p.itemId)}>{open === p.itemId ? "Close" : "Open"}</button></div>
      {open === p.itemId && <Review p={p} onChange={(items) => setData({ ...data, items })} />}</li>)}</ol>
  </>;
}
function Review({ p, onChange }: { p: Priority; onChange: (i: Priority[]) => void }) {
  const { url, canEdit } = useWs(), go = useNavigate(), { busy, error, run } = useAction(), [v, setV] = useState(p.inputs), [reason, setReason] = useState("");
  useEffect(() => { setV(p.inputs); setReason(""); }, [p]);
  const keys = Object.keys(HELP) as (keyof Inputs)[], changed = keys.filter((k) => v[k] !== p.inputs[k]);
  const save = (b: object) => run("save", async () => onChange((await patch<{ items: Priority[] }>(`${url}/priorities/${p.itemId}`, b)).items));
  return <div className="review"><h3>Why it ranks here</h3><p className="formula">{p.formula}</p><p>{p.reasoning} <EvidenceButton g={{ _id: p.itemId, name: p.name }}>Read the feedback</EvidenceButton></p>
    <Problem text={error} />
    {canEdit && <div className="actions">{p.decision !== "Approved" && <button className="ghost" disabled={!!busy} onClick={() => save({ decision: "Approved", reason: "" })}>Approve</button>}{p.decision !== "Rejected" && <button className="ghost" disabled={!!busy} onClick={() => save({ decision: "Rejected", reason: "" })}>Reject</button>}{p.decision !== "Undecided" && <button className="ghost" disabled={!!busy} onClick={() => save({ decision: "Undecided", reason: "" })}>Undo decision</button>}
      {p.decision !== "Rejected" && <button className="primary" disabled={!!busy} onClick={() => run("prd", async () => go(`/documents/${(await post<{ id: string }>(`${url}/documents`, { itemId: p.itemId })).id}`))}>{busy === "prd" ? "Writing the PRD…" : "Write a PRD"}</button>}</div>}
    <details><summary>{canEdit ? "Change the numbers" : "See the numbers"}</summary><div className="numbers"><div className="fields four">{keys.map((k) => <label key={k}>{HELP[k][0]} <small>{HELP[k][1]}</small><input type="number" min={HELP[k][2]} max={HELP[k][3]} step={HELP[k][4]} value={Number.isNaN(v[k]) ? "" : v[k]} disabled={!canEdit} onChange={(e) => setV({ ...v, [k]: e.target.valueAsNumber })} />{p.overridden.includes(k) && <small>You changed this. The estimate was {p.estimated[k]}.</small>}</label>)}</div>
      {canEdit && <><label>Why are you changing it?<input value={reason} maxLength={500} placeholder="Engineering estimate from the 20 Dec meeting" onChange={(e) => setReason(e.target.value)} /></label>
        <div className="actions"><button className="primary" disabled={!changed.length || changed.some((k) => Number.isNaN(v[k])) || !reason.trim() || !!busy} onClick={() => save({ inputs: Object.fromEntries(changed.map((k) => [k, v[k]])), reason })}>Save numbers</button>{p.overridden.length > 0 && <button className="ghost" disabled={!!busy} onClick={() => save({ inputs: Object.fromEntries(p.overridden.map((k) => [k, null])), reason: reason.trim() || "Went back to the estimates" })}>Use the estimates again</button>}</div></>}</div></details>
    {p.history.length > 0 && <details><summary>Change history</summary><ul className="history">{[...p.history].reverse().map((h, n) => <li key={n}>{day(h.at)}, {h.userName}: {h.change}.{h.reason && ` “${h.reason}”`}</li>)}</ul></details>}</div>;
}
