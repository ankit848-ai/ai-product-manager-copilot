import { Link, useNavigate } from "react-router-dom";
import { plural, post, reach, type Dashboard, type DocRow, type Group, type Priority, type Roadmap, type SummaryDoc } from "../api.ts";
import { Bars, Legend, Weekly } from "../charts.tsx";
import { Empty, EvidenceButton, Head, Loading, Problem, useAction, useLoad, useWs } from "../ui.tsx";

export function Trend({ g }: { g: Group }) {
  const { direction, recent, previous } = g.trend;
  return direction === "unknown" ? null : <span className={`trend ${direction}`} title={`${recent} in the latest 30 days, ${previous} in the 30 days before`}>{{ rising: "▲ Rising", falling: "▼ Falling", steady: "Steady" }[direction]}</span>;
}
export const Notes = ({ g }: { g: Group }) => <>{g.vocalCustomer && <p className="note warn">One customer sent {Math.round((g.topCustomerShare ?? 0) * 100)}% of this.</p>}{g.usage && g.usage.signal !== "neutral" && <p className={`note ${g.usage.signal === "conflict" ? "warn" : ""}`}>{g.usage.note}</p>}</>;

/** The six steps of the job, with the next one to do marked. */
function Steps({ d }: { d: Dashboard | null }) {
  const { url } = useWs(), p = useLoad<{ items: Priority[] }>(d ? `${url}/priorities` : null).data, docs = useLoad<DocRow[]>(d ? `${url}/documents` : null).data, plan = useLoad<Roadmap>(d ? `${url}/roadmap` : null).data, sum = useLoad<SummaryDoc | null>(d ? `${url}/summary` : null).data;
  const decided = p?.items.filter((i) => i.decision !== "Undecided").length ?? 0, found = d ? d.themes.length : 0;
  const steps: [string, string, string, boolean][] = [
    ["/import", "Upload feedback", d ? `${d.total.toLocaleString("en-IN")} comments` : "CSV, Excel, PDF or Word", !!d],
    ["/themes", "See the problems", found ? "Problems found" : "The app groups them for you", !!found],
    ["/priorities", "Choose what to fix", decided ? `${decided} decided` : "Approve or reject", decided > 0],
    ["/documents", "Get the PRD", docs?.length ? plural(docs.length, "PRD") : "Written with proof", !!docs?.length],
    ["/roadmap", "Plan the roadmap", plan?.items.length ? `${plural(plan.items.length, "item")} planned` : "Now, next and later", !!plan?.items.length],
    ["/summary", "Share the summary", sum ? "Ready to download" : "One page as a PDF", !!sum]];
  const next = steps.findIndex((s) => !s[3]);
  return <ol className="steps">{steps.map(([to, name, note, done], n) => <li key={to} className={done ? "done" : n === next ? "next" : ""}><Link to={to}><span className="num">{done ? "✓" : n + 1}</span><b>{name}</b><small>{n === next ? `Do this next. ${note}` : note}</small></Link></li>)}</ol>;
}

export function DashboardPage() {
  const { ws, url, canEdit } = useWs(), go = useNavigate();
  const { data: d, error } = useLoad<Dashboard>(`${url}/dashboard`);
  if (error && !d) return <Problem text={error} />;
  if (!d) return <Loading />;
  if (!d.total) return <><Head title={ws.name}>Follow these six steps, from customer feedback to a finished plan.</Head><Steps d={null} /><Start canEdit={canEdit} /></>;
  const top = d.themes[0], pct = (n: number) => `${Math.round((100 * n) / d.total)}%`;
  return <><Head title={ws.name}>{top ? <>The biggest problem is <EvidenceButton g={top}>{top.name}</EvidenceButton>, with {reach(top)}.</> : "No repeated problems were found yet."}</Head>
    <Steps d={d} />
    <dl className="figures"><div><dt>Comments</dt><dd>{d.total.toLocaleString("en-IN")}</dd></div><div><dt>Customers</dt><dd>{d.customers?.toLocaleString("en-IN") ?? "Unknown"}</dd></div><div><dt>Negative</dt><dd className="bad">{pct(d.sentiment.negative)}</dd></div><div><dt>Positive</dt><dd className="good">{pct(d.sentiment.positive)}</dd></div></dl>
    <div className="split">
      <section className="panel"><header><h2>Biggest problems</h2><Link to="/themes">See all</Link></header>
        <ol className="ranked">{d.themes.slice(0, 5).map((g) => <li key={g._id}><div className="line"><h3><EvidenceButton g={g}>{g.name}</EvidenceButton></h3><Trend g={g} /><span className="count">{reach(g)}</span></div>{g.quote && <blockquote>{g.quote.text}</blockquote>}<Notes g={g} /></li>)}</ol>{!d.themes.length && <p className="quiet">Nothing repeated was found.</p>}</section>
      <div className="column">
        <section className="panel"><header><h2>Comments per week</h2><Legend /></header>{d.weeks.length > 1 ? <Weekly weeks={d.weeks} /> : <p className="quiet">This feedback has no dates. Upload a file with a date column to see a chart.</p>}{d.weeks.length > 1 && d.undated > 0 && <p className="quiet">{plural(d.undated, "comment")} without a date {d.undated === 1 ? "is" : "are"} not shown.</p>}</section>
        <section className="panel"><header><h2>Features customers want</h2><Link to="/themes?kind=feature_request">See all</Link></header>{d.requests.length ? <ul className="ranked small">{d.requests.map((g) => <li key={g._id}><div className="line"><h3><EvidenceButton g={g}>{g.name}</EvidenceButton></h3><span className="count">{reach(g)}</span></div><Notes g={g} /></li>)}</ul> : <p className="quiet">No feature was asked for more than once.</p>}</section>
      </div></div>
    {d.quiet.length > 0 && <section className="panel callout"><h2>Problems customers aren't reporting</h2>{d.quiet.map((q) => <p key={q.feature}><b>{q.feature}</b>: {Math.round(q.dropOff * 100)}% of people leave here, but almost nobody wrote in about it.</p>)}</section>}
    <details className="more"><summary>More numbers</summary><div className="split even"><section className="panel"><header><h2>By type</h2></header><Bars rows={d.categories} onPick={(n) => go(`/feedback?category=${encodeURIComponent(n)}`)} /></section><section className="panel"><header><h2>By source</h2></header><Bars rows={d.sources.slice(0, 6)} onPick={(n) => go(`/feedback?source=${encodeURIComponent(n)}`)} /></section></div>{d.needsReview > 0 && <p><Link to="/feedback?review=1">{plural(d.needsReview, "label")} to check</Link></p>}</details>
  </>;
}

export function Samples() {
  const { url } = useWs(), { busy, error, run } = useAction(), go = useNavigate();
  const load = (set: string) => run(set, async () => { await post(`${url}/demo`, { set }); go("/import"); });
  return <><div className="samples"><button disabled={!!busy} onClick={() => load("tasklane")}><b>Tasklane, a fictional task app</b><span>120 invented rows with customers, dates and usage data. Shows every feature.</span></button><button disabled={!!busy} onClick={() => load("phone")}><b>Real phone reviews</b><span>1,122 marketplace reviews of one phone, without dates or customer IDs.</span></button></div><Problem text={error} /></>;
}
function Start({ canEdit }: { canEdit: boolean }) {
  return <Empty title="Start by uploading feedback">{canEdit ? <><p>Use customer reviews, support tickets or interview notes. CSV, Excel, PDF, Word, JSON and text files all work.</p><p><Link className="primary" to="/import">Upload feedback</Link></p><h3>No file yet? Try a sample</h3><Samples /></> : <p>A PM or admin needs to upload feedback first.</p>}</Empty>;
}
