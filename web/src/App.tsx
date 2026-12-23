import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Navigate, NavLink, Route, Routes, useNavigate } from "react-router-dom";
import { get, post, token, type Health, type Job, type Role, type User, type Workspace } from "./api.ts";
import { Sky, SAMPLE } from "./sky.tsx";
import { Dialog, EvidenceProvider, Loading, Problem, useAction, WorkspaceContext } from "./ui.tsx";
import { DashboardPage } from "./pages/Dashboard.tsx";
import { ImportPage } from "./pages/Import.tsx";
import { FeedbackPage } from "./pages/Feedback.tsx";
import { ThemesPage } from "./pages/Themes.tsx";
import { PrioritiesPage } from "./pages/Priorities.tsx";
import { DocumentPage, DocumentsPage } from "./pages/Documents.tsx";
import { AskPage } from "./pages/Ask.tsx";
import { SettingsPage } from "./pages/Settings.tsx";

const Brand = () => <p className="brand"><svg viewBox="0 0 24 24" aria-hidden><path d="M4 18 9 6l5 7 6-9" /><circle cx="4" cy="18" r="2" /><circle cx="9" cy="6" r="2.4" /><circle cx="14" cy="13" r="1.7" /><circle cx="20" cy="4" r="2" /></svg>Project Mythos</p>;
function ThemeSwitch() {
  const [light, setLight] = useState(document.documentElement.dataset.theme === "light");
  return <button className="link" onClick={() => { const t = light ? "dark" : "light"; document.documentElement.dataset.theme = t; try { localStorage.setItem("mythos-theme", t); } catch { /* the choice just isn't remembered */ } setLight(!light); }}>{light ? "Night" : "Day"} view</button>;
}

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
    <section className="pitch"><Brand /><h1>Every complaint is a star. Find the constellation.</h1><p>Project Mythos reads thousands of customer comments, shows the few problems that matter, and writes the PRD with proof.</p><Sky data={SAMPLE} height={330} still /></section>
    <form onSubmit={submit}><h2>{fresh ? "Create your account" : "Sign in"}</h2>
      {fresh && <label>Name<input name="name" autoComplete="name" required maxLength={80} /></label>}
      <label>Email<input name="email" type="email" autoComplete="email" required /></label>
      <label>Password<input name="password" type="password" autoComplete={fresh ? "new-password" : "current-password"} required minLength={fresh ? 8 : 1} />{fresh && <small>At least 8 characters.</small>}</label>
      <Problem text={error} /><button className="primary" disabled={!!busy}>{fresh ? "Create account" : "Sign in"}</button>
      <button type="button" className="link" onClick={() => { setFresh(!fresh); setError(null); }}>{fresh ? "I already have an account" : "Create an account"}</button></form>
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

const NAV = [["/", "Dashboard"], ["/import", "Import"], ["/feedback", "Feedback"], ["/themes", "Themes"], ["/priorities", "Priorities"], ["/documents", "PRDs"], ["/ask", "Ask"], ["/settings", "Settings"]];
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
    <header className="top"><Brand />
      <nav aria-label="Main"><ul>{NAV.map(([to, name]) => <li key={to}><NavLink to={to} end={to === "/"}>{name}</NavLink></li>)}</ul></nav>
      <div className="tools"><select aria-label="Workspace" value={id} onChange={(e) => (e.target.value === "+" ? setAdding(true) : (pick(e.target.value), go("/")))}>{rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}<option value="+">Create workspace…</option></select>
        {health && <span className="engine" title={health.llm ? health.model ?? "" : "Add GEMINI_API_KEY to the .env file to turn Gemini on"}><i className={health.ai ? (health.llm ? "on" : "part") : "off"} />{health.ai ? (health.llm ? "Gemini is on" : "Offline mode") : "AI service is not running"}</span>}
        <ThemeSwitch /><button className="link" title={user.email} onClick={() => { token.clear(); location.assign("/"); }}>Sign out</button></div></header>
    <main id="main">{active && <p className="working" role="status"><i />{active.type === "import" ? "Importing" : "Analysing"}. {active.progress}</p>}{failed && <Problem text={`The last ${failed.type} failed. ${failed.error}`} />}
      {error && <Problem text={error} />}{!ws && !error && <Loading />}
      {ws && <WorkspaceContext.Provider value={{ ws, url, canEdit: ws.role !== "Viewer", reload, version }}><EvidenceProvider><Routes>
        <Route path="/" element={<DashboardPage />} /><Route path="/import" element={<ImportPage />} /><Route path="/feedback" element={<FeedbackPage />} /><Route path="/themes" element={<ThemesPage />} /><Route path="/priorities" element={<PrioritiesPage />} />
        <Route path="/documents" element={<DocumentsPage />} /><Route path="/documents/:id" element={<DocumentPage />} /><Route path="/ask" element={<AskPage />} /><Route path="/settings" element={<SettingsPage />} /><Route path="*" element={<Navigate to="/" replace />} />
      </Routes></EvidenceProvider></WorkspaceContext.Provider>}</main>
    {adding && <Dialog title="Create workspace" onClose={() => setAdding(false)}><NewWorkspace onDone={async (x) => { await reloadRows(); setAdding(false); pick(x); go("/"); }} /></Dialog>}
  </div>;
}
