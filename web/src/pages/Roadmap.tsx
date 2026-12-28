import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { day, get, patch, plural, post, put, type Phase, type Roadmap, type RoadmapItem } from "../api.ts";
import { Empty, EvidenceButton, Head, Loading, Problem, useAction, useLoad, useWs } from "../ui.tsx";

const PHASES: Phase[] = ["Now", "Next", "Later"], ABOUT: Record<Phase, string> = { Now: "up to 4 weeks", Next: "up to 8 weeks", Later: "after that" };
type Place = { itemId: string; phase: Phase };

export function RoadmapPage() {
  const { url, canEdit } = useWs(), path = `${url}/roadmap`, { data, error, setData } = useLoad<Roadmap>(path), act = useAction();
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<{ phase: Phase; before: string | null } | null>(null), [said, setSaid] = useState("");
  if (!data) return error ? <Problem text={error} /> : <Loading />;
  const propose = () => act.run("propose", async () => { setData(await post<Roadmap>(`${path}/propose`)); });
  const save = (items: Place[]) => act.run("save", async () => setData(await put<Roadmap>(path, { items: items.map(({ itemId, phase }) => ({ itemId, phase })) })));
  /** Puts an item in a period, just before another item or at the end. */
  const move = (id: string, phase: Phase, before: string | null) => {
    if (before === id) return;
    const rest: Place[] = data.items.filter((i) => i.itemId !== id), at = before ? rest.findIndex((i) => i.itemId === before) : rest.findLastIndex((i) => PHASES.indexOf(i.phase) <= PHASES.indexOf(phase)) + 1;
    const next = rest.toSpliced(at, 0, { itemId: id, phase });
    if (next.every((n, i) => n.itemId === data.items[i]?.itemId && n.phase === data.items[i]?.phase)) return;
    const name = data.items.find((i) => i.itemId === id)?.name ?? data.missing.find((i) => i.itemId === id)?.name;
    void save(next).then((ok) => ok && setSaid(`${name} is now in ${phase}.`));
  };
  const settings = (b: object) => act.run("settings", async () => setData(await patch<Roadmap>(`${path}/settings`, b)));
  const effort = (id: string, value: number) => act.run("effort", async () => { await patch(`${url}/priorities/${id}`, { inputs: { effort: value }, reason: "Set on the roadmap" }); setData(await get<Roadmap>(path)); });
  if (!data.items.length) return <><Head title="Roadmap">What to build now, next and later.</Head><Problem text={act.error} /><Empty title="No roadmap yet">{data.missing.length ? <><p>Prism AI can arrange your priorities into a first plan. Approved items come first, then the highest scores. You can move everything afterwards.</p>{canEdit ? <button className="primary" disabled={!!act.busy} onClick={propose}>{act.busy ? "Planning…" : "Make a roadmap"}</button> : <p>A PM or admin needs to make it.</p>}</> : <p>Upload feedback first. The roadmap is built from your priorities.</p>}</Empty></>;
  return <><Head title="Roadmap" actions={canEdit && <button className="ghost" disabled={!!act.busy} onClick={() => confirm("Arrange everything again from the priorities? Your own order will be replaced.") && propose()}>Suggest a new order</button>}>{canEdit ? "Drag a card to change the order. The dates update by themselves." : "What will be built now, next and later."}</Head>
    <Problem text={act.error} />
    <div className="planbar"><label>People in the team<input key={data.teamSize} type="number" min={0.5} max={100} step={0.5} defaultValue={data.teamSize} disabled={!canEdit} onBlur={(e) => e.target.valueAsNumber !== data.teamSize && !Number.isNaN(e.target.valueAsNumber) && settings({ teamSize: e.target.valueAsNumber })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></label>
      <label>Start date<input key={data.startDate} type="date" defaultValue={data.startDate.slice(0, 10)} disabled={!canEdit} onBlur={(e) => e.target.value && e.target.value !== data.startDate.slice(0, 10) && settings({ startDate: e.target.value })} /></label></div>
    {data.warnings.length > 0 && <ul className="notes">{data.warnings.map((w) => <li key={w} className="note warn">{w}</li>)}</ul>}
    <Timeline items={data.items} />
    <p className="sr" role="status">{said}</p>
    <div className={`board ${act.busy ? "busy" : ""}`}>{PHASES.map((phase) => { const cards = data.items.filter((i) => i.phase === phase); return <section key={phase} className={over?.phase === phase && over.before === null ? "over" : ""} onDragOver={(e) => { if (drag) { e.preventDefault(); setOver({ phase, before: null }); } }} onDrop={(e) => { e.preventDefault(); if (drag) move(drag, phase, over?.phase === phase ? over.before : null); setDrag(null); setOver(null); }}>
      <header><h2>{phase}</h2><small>{ABOUT[phase]}{cards.length > 0 && `, ${plural(data.load[phase], "week")} planned`}</small></header>
      <ol>{cards.map((i, n) => <Card key={i.itemId} i={i} canEdit={canEdit && !act.busy} dragging={drag === i.itemId} over={over?.before === i.itemId} first={n === 0} last={n === cards.length - 1}
        onStart={() => setDrag(i.itemId)} onEnd={() => { setDrag(null); setOver(null); }} onOver={() => setOver({ phase, before: i.itemId })} onEffort={(v) => effort(i.itemId, v)} onPhase={(p) => move(i.itemId, p, null)}
        onUp={() => move(i.itemId, phase, cards[n - 1].itemId)} onDown={() => move(i.itemId, phase, cards[n + 2]?.itemId ?? null)} onRemove={() => save(data.items.filter((x) => x.itemId !== i.itemId))} />)}</ol>
      {!cards.length && <p className="quiet">{canEdit ? "Drop a card here." : "Nothing planned."}</p>}</section>; })}</div>
    {data.missing.length > 0 && <details className="more"><summary>Not on the roadmap ({data.missing.length})</summary><ul className="left-out">{data.missing.map((m) => <li key={m.itemId}><span>{m.name} <small>score {m.score}</small></span>{m.decision === "Rejected" ? <small>Rejected</small> : canEdit && <button className="link" disabled={!!act.busy} onClick={() => move(m.itemId, "Later", null)}>Add to Later</button>}</li>)}</ul></details>}
  </>;
}

function Card({ i, canEdit, dragging, over, first, last, onStart, onEnd, onOver, onEffort, onPhase, onUp, onDown, onRemove }: { i: RoadmapItem; canEdit: boolean; dragging: boolean; over: boolean; first: boolean; last: boolean; onStart: () => void; onEnd: () => void; onOver: () => void; onEffort: (v: number) => void; onPhase: (p: Phase) => void; onUp: () => void; onDown: () => void; onRemove: () => void }) {
  return <li className={`${dragging ? "dragging" : ""} ${over ? "over" : ""}`} draggable={canEdit} onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", i.name); onStart(); }} onDragEnd={onEnd} onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); onOver(); }}>
    <h3>{i.name}</h3><p className="quiet">{day(i.start)} to {day(i.end)}{i.decision === "Approved" && <span className="decision approved"> Approved</span>}</p>
    <p className="why">{i.reason} <EvidenceButton g={{ _id: i.itemId, name: i.name }}>Read the feedback</EvidenceButton>{i.prd && <> <Link to={`/documents/${i.prd.id}`}>Open the PRD</Link></>}</p>
    <label className="effort"><input key={i.effort} type="number" min={0.25} max={200} step={0.25} defaultValue={i.effort} disabled={!canEdit} aria-label={`Weeks of work for one person: ${i.name}`} onBlur={(e) => { const v = e.target.valueAsNumber; if (v >= 0.25 && (v !== i.effort)) onEffort(v); }} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /><span>weeks of work for one person</span></label>{!i.effortSet && <p className="guess-note">This effort is a guess.{canEdit && <> <button className="link" onClick={() => onEffort(i.effort)}>It&apos;s right</button></>}</p>}
    {canEdit && <div className="tools"><select aria-label={`Period for ${i.name}`} value={i.phase} onChange={(e) => onPhase(e.target.value as Phase)}>{PHASES.map((p) => <option key={p}>{p}</option>)}</select><button className="ghost" disabled={first} onClick={onUp} aria-label={`Move ${i.name} up`}>↑</button><button className="ghost" disabled={last} onClick={onDown} aria-label={`Move ${i.name} down`}>↓</button><button className="link" onClick={onRemove}>Remove</button></div>}</li>;
}

function Timeline({ items }: { items: RoadmapItem[] }) {
  const DAY = 864e5, from = Math.min(...items.map((i) => +new Date(i.start))), to = Math.max(...items.map((i) => +new Date(i.end))) + DAY, span = to - from;
  const ticks: number[] = [], first = new Date(from); // the first day of each month inside the plan
  for (let d = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1); d < to; d = Date.UTC(new Date(d).getUTCFullYear(), new Date(d).getUTCMonth() + 1, 1)) ticks.push(d);
  const every = Math.ceil(ticks.length / 6), at = (d: number) => `${((d - from) / span) * 100}%`;
  return <figure className="panel timeline" aria-label="Timeline. The same dates are on the cards below."><div className="months"><span style={{ left: 0 }}>{day(items[0].start)}</span>{ticks.filter((_, n) => n % every === 0).map((d) => (d - from) / span > 0.16 && (d - from) / span < 0.95 && <span key={d} style={{ left: at(d) }}>{new Date(d).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })}</span>)}</div>
    {items.map((i) => <div key={i.itemId} className="lane" title={`${i.name}: ${day(i.start)} to ${day(i.end)}`}><span>{i.name}</span><div><i className={`${i.phase} ${i.effortSet ? "" : "guess"}`} style={{ left: at(+new Date(i.start)), width: `${Math.max(0.6, ((+new Date(i.end) + DAY - +new Date(i.start)) / span) * 100)}%` } as CSSProperties} /></div></div>)}
    <figcaption className="legend">{PHASES.map((p) => <span key={p}><i className={p} />{p}</span>)}{items.some((i) => !i.effortSet) && <span><i className="Now guess" />Striped: the effort is a guess</span>}</figcaption></figure>;
}
