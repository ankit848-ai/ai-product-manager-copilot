import { Link, useNavigate } from "react-router-dom";
import { plural, post, reach, type Dashboard, type Group } from "../api.ts";
import { Bars, Legend, MoodBar, Weekly } from "../charts.tsx";
import { Sky } from "../sky.tsx";
import { Empty, EvidenceButton, Loading, Problem, useAction, useLoad, useWs } from "../ui.tsx";

export function Trend({ g }: { g: Group }) {
  const { direction, recent, previous } = g.trend;
  return direction === "unknown" ? null : <span className={`trend ${direction}`} title={`${recent} in the latest 30 days, ${previous} in the 30 days before`}>{{ rising: "▲ Rising", falling: "▼ Falling", steady: "Steady" }[direction]}</span>;
}
export const Notes = ({ g }: { g: Group }) => <>{g.vocalCustomer && <p className="note warn">One customer sent {Math.round((g.topCustomerShare ?? 0) * 100)}% of this.</p>}{g.usage && g.usage.signal !== "neutral" && <p className={`note ${g.usage.signal === "conflict" ? "warn" : ""}`}>{g.usage.note}</p>}</>;

export function DashboardPage() {
  const { ws, url, canEdit } = useWs(), go = useNavigate();
  const { data: d, error } = useLoad<Dashboard>(`${url}/dashboard`);
  if (error && !d) return <Problem text={error} />;
  if (!d) return <Loading />;
  if (!d.total) return <Start canEdit={canEdit} />;
  const top = d.themes[0], pct = (n: number) => `${Math.round((100 * n) / d.total)}%`;
  return <>
    <header className="lead">{top ? <h1>Customers struggle most with <EvidenceButton g={top}>{top.name.toLowerCase()}</EvidenceButton></h1> : <h1>{plural(d.total, "feedback item")}, no recurring problems yet</h1>}
      <p>{top && <>{reach(top)}{top.trend.direction === "rising" ? ", and rising. " : ". "}</>}{ws.lastRelease && <Link to={`/ask?q=${encodeURIComponent("What are users complaining about most since the last release?")}`}>See what changed since the last release</Link>}{" "}<a href={`http://${location.hostname}:8501`} target="_blank" rel="noreferrer">Open the report view</a></p></header>
    <Sky data={d.sky} />
    <dl className="figures"><div><dt>Feedback items</dt><dd>{d.total.toLocaleString("en-IN")}</dd></div><div><dt>Customers</dt><dd>{d.customers?.toLocaleString("en-IN") ?? "Unknown"}</dd>{!d.customers && <small>The import has no customer IDs</small>}</div><div><dt>Negative</dt><dd>{pct(d.sentiment.negative)}</dd></div><div><dt>Positive</dt><dd>{pct(d.sentiment.positive)}</dd></div>{d.needsReview > 0 && <div><dt>Labels to check</dt><dd><Link to="/feedback?review=1">{d.needsReview}</Link></dd></div>}</dl>
    <div className="split">
      <section className="panel"><header><h2>Top pain points</h2><Link to="/themes">All themes</Link></header>
        <ol className="ranked">{d.themes.map((g) => <li key={g._id}><div className="line"><h3><EvidenceButton g={g}>{g.name}</EvidenceButton></h3><Trend g={g} /><span className="count">{reach(g)}</span></div><MoodBar value={g.sentiment} label={g.name} />{g.quote && <blockquote>{g.quote.text}</blockquote>}<Notes g={g} /></li>)}</ol>{!d.themes.length && <p className="quiet">Nothing recurring was found.</p>}</section>
      <div className="column">
        <section className="panel"><header><h2>Feedback per week</h2><Legend /></header>{d.weeks.length > 1 ? <Weekly weeks={d.weeks} /> : <p className="quiet">This feedback has no dates, so there is no trend to show. Import a file with a date column to see one.</p>}{d.weeks.length > 1 && d.undated > 0 && <p className="quiet">{plural(d.undated, "item")} without a date {d.undated === 1 ? "is" : "are"} not shown.</p>}</section>
        <section className="panel"><header><h2>Most requested features</h2><Link to="/themes?kind=feature_request">All requests</Link></header>{d.requests.length ? <ul className="ranked small">{d.requests.map((g) => <li key={g._id}><div className="line"><h3><EvidenceButton g={g}>{g.name}</EvidenceButton></h3><span className="count">{reach(g)}</span></div><Notes g={g} /></li>)}</ul> : <p className="quiet">No feature was requested more than once.</p>}</section>
      </div></div>
    {d.quiet.length > 0 && <section className="panel callout"><h2>Problems customers aren't reporting</h2>{d.quiet.map((q) => <p key={q.feature}><b>{q.feature}</b>: {Math.round(q.dropOff * 100)}% drop off here, but almost nobody wrote in about it.</p>)}</section>}
    <div className="split even"><section className="panel"><header><h2>By type</h2></header><Bars rows={d.categories} onPick={(n) => go(`/feedback?category=${encodeURIComponent(n)}`)} /></section><section className="panel"><header><h2>By source</h2></header><Bars rows={d.sources.slice(0, 6)} onPick={(n) => go(`/feedback?source=${encodeURIComponent(n)}`)} /></section></div>
  </>;
}

export function Samples() {
  const { url } = useWs(), { busy, error, run } = useAction(), go = useNavigate();
  const load = (set: string) => run(set, async () => { await post(`${url}/demo`, { set }); go("/import"); });
  return <><div className="samples"><button disabled={!!busy} onClick={() => load("tasklane")}><b>Tasklane, a fictional task app</b><span>120 invented rows with customers, dates and usage data. Shows every feature.</span></button><button disabled={!!busy} onClick={() => load("phone")}><b>Real phone reviews</b><span>1,122 marketplace reviews of one phone, without dates or customer IDs.</span></button></div><Problem text={error} /></>;
}
function Start({ canEdit }: { canEdit: boolean }) {
  return <Empty title="Bring in some feedback">{canEdit ? <><p>Upload reviews, tickets or requests as CSV, JSON or text. You'll see the main problems within a minute.</p><p><Link className="primary" to="/import">Import feedback</Link></p><h3>Or start with sample data</h3><Samples /></> : <p>A PM or admin needs to import feedback first.</p>}</Empty>;
}
