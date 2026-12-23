import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { day, get, patch, type Claim, type Feedback, type Sentiment, type Workspace } from "./api.ts";

export const WorkspaceContext = createContext<{ ws: Workspace; url: string; canEdit: boolean; reload: () => void; version: number }>(null!);
export const useWs = () => useContext(WorkspaceContext);

/** Loads data and reloads when the workspace changes underneath it. */
export function useLoad<T>(url: string | null) {
  const { version } = useWs();
  const [state, set] = useState<{ data?: T; error?: string }>({});
  const load = useCallback(async () => { if (url) try { set({ data: await get<T>(url) }); } catch (e) { set((s) => ({ ...s, error: (e as Error).message })); } }, [url]);
  useEffect(() => { void load(); }, [load, version]);
  return { ...state, reload: load, setData: (data: T) => set({ data }) };
}
/** Runs an action, showing its progress and any error. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const run = async (name: string, fn: () => Promise<unknown>) => { setBusy(name); setError(null); try { await fn(); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(null); } };
  return { busy, error, run, setError };
}

export const Problem = ({ text }: { text?: string | null }) => (text ? <p className="problem" role="alert">{text}</p> : null);
export const Loading = () => <p className="quiet" role="status">Loading…</p>;
export function Empty({ title, children }: { title: string; children: ReactNode }) { return <div className="empty"><h2>{title}</h2>{children}</div>; }
export const Head = ({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) => <header className="head"><div><h1>{title}</h1>{children && <p>{children}</p>}</div>{actions && <div className="actions">{actions}</div>}</header>;

export const Mood = ({ value }: { value: Sentiment }) => <span className={`mood ${value}`}><i aria-hidden />{value[0].toUpperCase() + value.slice(1)}</span>;
const FLAGS: Record<string, string> = { unsupported: "No evidence cited", weak: "Check the evidence", assumption: "Proposal" };
export const Flag = ({ status }: { status: string }) => (FLAGS[status] ? <span className={`flag ${status}`}>{FLAGS[status]}</span> : null);

export function Dialog({ title, onClose, children, side }: { title: string; onClose: () => void; children: ReactNode; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={side ? "side" : ""} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === ref.current && onClose()}><div className="sheet"><header><h2>{title}</h2><button className="ghost" onClick={onClose}>Close</button></header>{children}</div></dialog>;
}

/* Evidence: anything highlighted opens the customer's own words. */
type Target = { title: string; ids?: string[]; group?: string };
export const EvidenceContext = createContext<(t: Target) => void>(null!);
export const useEvidence = () => useContext(EvidenceContext);
export function EvidenceProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<Target | null>(null);
  return <EvidenceContext.Provider value={setTarget}>{children}{target && <EvidencePanel target={target} onClose={() => setTarget(null)} />}</EvidenceContext.Provider>;
}
function EvidencePanel({ target, onClose }: { target: Target; onClose: () => void }) {
  const { url } = useWs();
  const { data, error } = useLoad<{ total: number; items: Feedback[] }>(`${url}/feedback?${target.group ? `group=${target.group}` : `ids=${target.ids!.slice(0, 200).join(",")}`}`);
  return <Dialog side title={target.title} onClose={onClose}><Problem text={error} />{!data && !error && <Loading />}{data && <><p className="quiet">{data.total === 1 ? "1 feedback item" : `${data.total} feedback items`}, in the customers' own words. Personal details are masked.</p><ul className="quotes">{data.items.map((f) => <Quote key={f._id} f={f} />)}</ul></>}</Dialog>;
}
export function Quote({ f, children }: { f: Feedback; children?: ReactNode }) {
  return <li className="quote"><p><mark className="ref">{f.ref}</mark> {f.rawText}</p><div className="meta"><Mood value={f.sentiment} /><span>{f.category}</span><span>{f.source}</span><span>{day(f.date)}</span>{f.customerId && <span>Customer {f.customerId}</span>}{f.rating && <span>{f.rating} of 5 stars</span>}{f.language !== "en" && <span>Not in English</span>}</div>{children}</li>;
}
export function Refs({ claim, refs, title = "Evidence" }: { claim: Pick<Claim, "citations">; refs: Record<string, string>; title?: string }) {
  const open = useEvidence(), ids = claim.citations.filter((c) => refs[c]);
  if (!ids.length) return null;
  return <span className="refs">{ids.slice(0, 3).map((c) => <button key={c} className="chip" onClick={() => open({ title, ids: [c] })} aria-label={`Show feedback ${refs[c]}`}>{refs[c]}</button>)}{ids.length > 3 && <button className="chip" onClick={() => open({ title, ids })}>{`all ${ids.length}`}</button>}</span>;
}
export const EvidenceButton = ({ g, children }: { g: { _id: string; name: string }; children: ReactNode }) => { const open = useEvidence(); return <button className="marker" onClick={() => open({ title: g.name, group: g._id })}>{children}</button>; };

export function FixLabels({ f, onDone }: { f: Feedback; onDone: () => void }) {
  const { url } = useWs(), { run, error } = useAction();
  const save = (b: object) => run("save", async () => { await patch(`${url}/feedback/${f._id}`, b); onDone(); });
  return <div className="fix"><label>Type <select value={f.category} onChange={(e) => save({ category: e.target.value })}>{["Bug", "Feature Request", "Complaint", "Praise", "Question"].map((c) => <option key={c}>{c}</option>)}</select></label><label>Sentiment <select value={f.sentiment} onChange={(e) => save({ sentiment: e.target.value })}>{["negative", "neutral", "positive"].map((c) => <option key={c}>{c}</option>)}</select></label>{f.needsReview && <button className="ghost" onClick={() => save({})}>Labels are right</button>}<Problem text={error} /></div>;
}
