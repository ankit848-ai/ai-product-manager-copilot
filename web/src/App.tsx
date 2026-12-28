import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Navigate, NavLink, Route, Routes, useNavigate } from "react-router-dom";
import { get, post, token, type Health, type Job, type Role, type User, type Workspace } from "./api.ts";
import { Dialog, EvidenceProvider, Loading, Problem, useAction, WorkspaceContext } from "./ui.tsx";
import { DashboardPage } from "./pages/Dashboard.tsx";
import { ImportPage } from "./pages/Import.tsx";
import { FeedbackPage } from "./pages/Feedback.tsx";
import { ThemesPage } from "./pages/Themes.tsx";
import { PrioritiesPage } from "./pages/Priorities.tsx";
import { DocumentPage, DocumentsPage } from "./pages/Documents.tsx";
import { AskPage } from "./pages/Ask.tsx";
import { RoadmapPage } from "./pages/Roadmap.tsx";
import { SummaryPage } from "./pages/Summary.tsx";
import { UsagePage } from "./pages/Usage.tsx";
import { SettingsPage } from "./pages/Settings.tsx";

const Brand = () => <p className="brand"><svg viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="7" /><path d="M16 7 26 24H6Z" /></svg>Prism AI</p>;

type Row = { id: string; name: string; role: Role };
export function App() {
  const [user, setUser] = useState<User | null | undefined>(token.get() ? undefined : null);
  useEffect(() => { if (user === undefined) get<User>("/me").then(setUser, () => setUser(null)); }, [user]);
  if (user === undefined) return <main className="center"><Loading /></main>;
  return user ? <Shell user={user} /> : <SignIn onDone={setUser} />;
}

function SignIn({ onDone }: { onDone: (u: User) => void }) {
  const [fresh, setFresh] = useState(false), { busy, error, run, setError } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.currentTarget));
    void run("go", async () => { const r = await post<{ token: string; user: User }>(fresh ? "/auth/register" : "/auth/login", b); token.set(r.token); onDone(r.user); });
  };
  return <main className="signin">
    <form onSubmit={submit}><Brand /><p className="quiet">Turns customer feedback into a clear list of problems and a ready PRD.</p><h1>{fresh ? "Create your account" : "Sign in"}</h1>
      {fresh && <label>Name<input name="name" autoComplete="name" required maxLength={80} /></label>}
      <label>Email<input name="email" type="email" autoComplete="email" required /></label>
      <label>Password<input name="password" type="password" autoComplete={fresh ? "new-password" : "current-password"} required minLength={fresh ? 8 : 1} />{fresh && <small>At least 8 characters.</small>}</label>
      <Problem text={error} /><button className="primary" disabled={!!busy}>{fresh ? "Create account" : "Sign in"}</button>
      <button type="button" className="link" onClick={() => { setFresh(!fresh); setError(null); }}>{fresh ? "I already have an account" : "New here? Create an account"}</button></form>
  </main>;
}

function Shell({ user }: { user: User }) {
  const [rows, setRows] = useState<Row[] | null>(null), [id, setId] = useState(localStorage.getItem("pm-copilot-ws")), [error, setError] = useState("");
  const load = useCallback(() => get<Row[]>("/workspaces").then(setRows, (e) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const pick = (x: string) => { localStorage.setItem("pm-copilot-ws", x); setId(x); };
  if (!rows) return <main className="center">{error ? <Problem text={error} /> : <Loading />}</main>;
  if (!rows.length) return <main className="center"><NewWorkspace onDone={async (x) => { await load(); pick(x); }} first /></main>;
  const current = rows.find((r) => r.id === id) ?? rows[0];
  return <Inside key={current.id} user={user} rows={rows} id={current.id} pick={pick} reloadRows={load} />;
}

function NewWorkspace({ onDone, first }: { onDone: (id: string) => Promise<unknown>; first?: boolean }) {
  const { busy, error, run } = useAction();
  return <form className="stack narrow" onSubmit={(e) => { e.preventDefault(); const name = new FormData(e.currentTarget).get("name"); void run("new", async () => onDone((await post<Row>("/workspaces", { name })).id)); }}>
    {first && <><h1>Create your first workspace</h1><p className="quiet">Use one workspace per product. Its feedback stays separate from every other workspace.</p></>}
    <label>Product or team name<input name="name" required maxLength={80} autoFocus /></label><Problem text={error} /><button className="primary" disabled={!!busy}>Create workspace</button></form>;
}

/* One simple line icon per page. */
const ICONS: Record<string, string> = {
  home: "M4 11 12 4l8 7v9h-5v-6H9v6H4Z", upload: "M12 16V4M7 9l5-5 5 5M4 16v4h16v-4", problems: "M12 4 21 20H3ZM12 10v4M12 17v.5", priorities: "M4 6h16M4 12h11M4 18h6",
  prd: "M6 3h8l4 4v14H6ZM14 3v4h4M9 12h6M9 16h6", feedback: "M4 5h16v11H9l-5 4Z", ask: "M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 17v.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", reports: "M5 20V11M12 20V4M19 20v-6", roadmap: "M4 6h9M8 12h9M13 18h7M4 3v18", summary: "M5 4h14v16H5ZM8 8h8M8 12h8M8 16h4", usage: "M4 18a8 8 0 1 1 16 0M12 18l4-6", settings: "M4 7h9M17 7h3M4 17h3M11 17h9M13 5v4M7 15v4",
};
const Icon = ({ name }: { name: string }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden><path d={ICONS[name]} /></svg>;
const NAV = [["/", "Home", "home"], ["/import", "Upload feedback", "upload"], ["/themes", "Problems", "problems"], ["/priorities", "Priorities", "priorities"], ["/documents", "PRDs", "prd"], ["/roadmap", "Roadmap", "roadmap"], ["/summary", "Summary", "summary"], ["/feedback", "All feedback", "feedback"], ["/ask", "Ask a question", "ask"], ["/usage", "AI usage", "usage"], ["/settings", "Settings", "settings"]];
function Inside({ user, rows, id, pick, reloadRows }: { user: User; rows: Row[]; id: string; pick: (id: string) => void; reloadRows: () => Promise<unknown> }) {
  const url = `/workspaces/${id}`, go = useNavigate();
  const [ws, setWs] = useState<Workspace | null>(null), [error, setError] = useState(""), [version, bump] = useState(0), [adding, setAdding] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]), [health, setHealth] = useState<Health | null>(null);
  const reload = useCallback(() => { bump((v) => v + 1); void reloadRows(); }, [reloadRows]);
  useEffect(() => { get<Workspace>(url).then((w) => { setWs(w); setError(""); }, (e) => setError(e.message)); get<Health>("/health").then(setHealth, () => {}); }, [url, version]);
  // Follow background work, and refresh every page when it finishes.
  useEffect(() => {
    let live = true, timer = 0, working = false, seen: string | null = null;
    const poll = async () => {
      try { const j = await get<Job[]>(`${url}/jobs`); if (!live) return; const now = j.some((x) => x.status === "queued" || x.status === "running"); const state = j.map((x) => x._id + x.status).join(); setJobs(j); if (seen !== null && state !== seen) bump((v) => v + 1); seen = state; working = now; } catch { /* the page itself shows connection errors */ }
      if (live) timer = window.setTimeout(poll, working ? 900 : 2000);
    };
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [url]);
  const active = jobs.find((j) => j.status === "running") ?? jobs.find((j) => j.status === "queued"), failed = !active && jobs[0]?.status === "failed" ? jobs[0] : null;
  return <div className="shell">
    <aside className="side-nav"><Brand />
      <label className="pick">Workspace<select value={id} onChange={(e) => (e.target.value === "+" ? setAdding(true) : (pick(e.target.value), go("/")))}>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}<option value="+">+ Create new</option></select></label>
      <nav aria-label="Main"><ul>{NAV.map(([to, name, icon]) => <li key={to}><NavLink to={to} end={to === "/"}><Icon name={icon} />{name}</NavLink></li>)}{health?.reports && <li><a href={`http://${location.hostname}:8501`} target="_blank" rel="noreferrer"><Icon name="reports" />Reports (new tab)</a></li>}</ul></nav>
      <div className="who">{health && <p className="engine"><i className={health.ai ? (health.llm ? "on" : "part") : "off"} />{health.ai ? (health.llm ? "Gemini is on" : "Working without Gemini") : "AI service is not running"}</p>}
        <p><b>{user.name}</b><button className="link" title={user.email} onClick={() => { token.clear(); location.assign("/"); }}>Sign out</button></p></div></aside>
    <main id="main">{active && <p className="working" role="status"><i />{active.type === "import" ? "Uploading" : "Finding problems"}. {active.progress}</p>}{failed && <Problem text={`The last ${failed.type} failed. ${failed.error}`} />}
      {error && <Problem text={error} />}{!ws && !error && <Loading />}
      {ws && <WorkspaceContext.Provider value={{ ws, url, canEdit: ws.role !== "Viewer", reload, version }}><EvidenceProvider><Routes>
        <Route path="/" element={<DashboardPage />} /><Route path="/import" element={<ImportPage />} /><Route path="/feedback" element={<FeedbackPage />} /><Route path="/themes" element={<ThemesPage />} /><Route path="/priorities" element={<PrioritiesPage />} />
        <Route path="/documents" element={<DocumentsPage />} /><Route path="/documents/:id" element={<DocumentPage />} /><Route path="/roadmap" element={<RoadmapPage />} /><Route path="/summary" element={<SummaryPage />} /><Route path="/usage" element={<UsagePage />} /><Route path="/ask" element={<AskPage />} /><Route path="/settings" element={<SettingsPage />} /><Route path="*" element={<Navigate to="/" replace />} />
      </Routes></EvidenceProvider></WorkspaceContext.Provider>}</main>
    {adding && <Dialog title="Create workspace" onClose={() => setAdding(false)}><NewWorkspace onDone={async (x) => { await reloadRows(); setAdding(false); pick(x); go("/"); }} /></Dialog>}
  </div>;
}
