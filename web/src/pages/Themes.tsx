import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { patch, plural, post, reach, type Analysis, type Feedback, type Group, type Kind } from "../api.ts";
import { Legend, MoodBar } from "../charts.tsx";
import { Dialog, Empty, EvidenceButton, Head, Loading, Problem, useAction, useLoad, useWs } from "../ui.tsx";
import { Notes, Trend } from "./Dashboard.tsx";

export function ThemesPage() {
  const { url, canEdit, reload } = useWs(), { data, error } = useLoad<{ themes: Group[]; requests: Group[]; analysis: Analysis }>(`${url}/groups`), act = useAction();
  const [params, setParams] = useSearchParams(), kind = (params.get("kind") ?? "pain_point") as Kind, [picked, setPicked] = useState<string[]>([]), [renaming, setRenaming] = useState<Group | null>(null), [splitting, setSplitting] = useState<Group | null>(null);
  if (!data) return error ? <Problem text={error} /> : <Loading />;
  const rows = kind === "pain_point" ? data.themes : data.requests, show = (k: Kind) => { setPicked([]); setParams(k === "pain_point" ? {} : { kind: k }); };
  return <><Head title="Themes" actions={canEdit && <button className="ghost" disabled={!!act.busy} onClick={() => act.run("again", async () => { await post(`${url}/analyse`); reload(); })}>Run analysis again</button>}>Grouped from the wording of the feedback, and ordered by how many different customers are behind each one.</Head>
    <div className="tabs" role="group" aria-label="Show"><button aria-pressed={kind === "pain_point"} onClick={() => show("pain_point")}>Pain points {data.themes.length}</button><button aria-pressed={kind === "feature_request"} onClick={() => show("feature_request")}>Feature requests {data.requests.length}</button><Legend /></div>
    <Problem text={act.error} />{data.analysis?.llmError && <Problem text={`Gemini wasn't used for this analysis: ${data.analysis.llmError}. The offline method was used instead.`} />}
    {picked.length > 0 && <div className="bar"><span>{plural(picked.length, "group")} selected</span><button className="primary" disabled={picked.length < 2 || !!act.busy} onClick={() => act.run("merge", async () => { await post(`${url}/groups/merge`, { ids: picked }); setPicked([]); reload(); })}>Merge into “{rows.find((r) => r._id === picked[0])?.name}”</button><button className="ghost" onClick={() => setPicked([])}>Clear</button></div>}
    {!rows.length && <Empty title={kind === "pain_point" ? "No recurring problems" : "No repeated requests"}><p>Groups appear once at least two items describe the same thing.</p></Empty>}
    <ul className="groups">{rows.map((g) => <li key={g._id} className="panel"><div className="line">{canEdit && <input type="checkbox" aria-label={`Select ${g.name}`} checked={picked.includes(g._id)} onChange={(e) => setPicked(e.target.checked ? [...picked, g._id] : picked.filter((x) => x !== g._id))} />}<h2><EvidenceButton g={g}>{g.name}</EvidenceButton></h2><Trend g={g} /><span className="count">{reach(g)}</span></div>
      <MoodBar value={g.sentiment} label={g.name} />{g.summary && <p>{g.summary}</p>}{g.keywords.length > 0 && <p className="quiet">Common words: {g.keywords.join(", ")}</p>}<Notes g={g} />
      {canEdit && <div className="actions"><button className="link" onClick={() => setRenaming(g)}>Rename</button>{g.mentions > 1 && <button className="link" onClick={() => setSplitting(g)}>Split</button>}{g.edited && <span className="quiet">Edited by your team, so new analyses keep it.</span>}</div>}</li>)}</ul>
    {data.analysis?.method && <p className="quiet">Method: {data.analysis.method}. {plural(data.analysis.ungrouped ?? 0, "item")} didn't fit any group.</p>}
    {renaming && <Dialog title="Rename group" onClose={() => setRenaming(null)}><form className="stack" onSubmit={(e) => { e.preventDefault(); const name = new FormData(e.currentTarget).get("name"); void act.run("name", async () => { await patch(`${url}/groups/${renaming._id}`, { name }); setRenaming(null); reload(); }); }}><label>Name<input name="name" defaultValue={renaming.name} maxLength={90} required autoFocus /></label><Problem text={act.error} /><button className="primary">Save name</button></form></Dialog>}
    {splitting && <Split g={splitting} onClose={() => setSplitting(null)} />}
  </>;
}
function Split({ g, onClose }: { g: Group; onClose: () => void }) {
  const { url, reload } = useWs(), { data } = useLoad<{ items: Feedback[] }>(`${url}/feedback?group=${g._id}`), [ids, setIds] = useState<string[]>([]), { error, run, busy } = useAction();
  return <Dialog side title={`Split ${g.name}`} onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); const name = new FormData(e.currentTarget).get("name"); void run("split", async () => { await post(`${url}/groups/${g._id}/split`, { name, feedbackIds: ids }); onClose(); reload(); }); }}><p>Choose the feedback that belongs in a separate group.</p><label>New group name<input name="name" maxLength={90} required /></label><Problem text={error} /><button className="primary" disabled={!ids.length || !!busy}>Move {plural(ids.length, "item")}</button><ul className="choices">{data?.items.map((f) => <li key={f._id}><label><input type="checkbox" checked={ids.includes(f._id)} onChange={(e) => setIds(e.target.checked ? [...ids, f._id] : ids.filter((x) => x !== f._id))} /><span><mark className="ref">{f.ref}</mark> {f.rawText}</span></label></li>)}</ul></form></Dialog>;
}
