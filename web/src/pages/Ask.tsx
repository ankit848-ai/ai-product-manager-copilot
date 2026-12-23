import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { del, post, type Chat } from "../api.ts";
import { Flag, Head, Loading, Problem, Refs, useAction, useLoad, useWs } from "../ui.tsx";

const IDEAS = ["What are users complaining about most since the last release?", "Which features do customers ask for?", "What should we fix first?", "How do customers feel in the last 30 days?"];
export function AskPage() {
  const { url } = useWs(), { data, error, setData } = useLoad<Chat[]>(`${url}/chat`), act = useAction(), [params, setParams] = useSearchParams(), [text, setText] = useState(params.get("q") ?? ""), [waiting, setWaiting] = useState(""), end = useRef<HTMLDivElement>(null);
  useEffect(() => { if (params.get("q")) setParams({}, { replace: true }); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [data, waiting]);
  const ask = async (question: string) => { setText(""); setWaiting(question); const ok = await act.run("ask", async () => { const r = await post<Chat>(`${url}/chat`, { question }); setData([...(data ?? []), r]); }); setWaiting(""); if (!ok) setText(question); };
  return <div className="ask"><Head title="Ask" actions={!!data?.length && <button className="ghost" onClick={() => act.run("clear", async () => { await del(`${url}/chat`); setData([]); })}>Clear my chat</button>}>Answers come only from this workspace's feedback. If the data can't answer, it says so.</Head><Problem text={error} />{!data && !error && <Loading />}
    <div className="talk" aria-live="polite">{data?.map((m) => <div key={m._id}><p className="q">{m.question}</p><div className={`a ${m.answer.enough ? "" : "none"}`}>{m.answer.window && <p className="quiet">Looking at feedback {m.answer.window}</p>}{m.answer.segments.map((s, n) => <p key={n}>{s.text} <Refs claim={s} refs={m.answer.refs ?? {}} title="Evidence for this answer" /> {s.status !== "computed" && <Flag status={s.status} />}</p>)}{m.answer.llmError && <Problem text={`Gemini wasn't available: ${m.answer.llmError}. This answer was counted offline.`} />}</div></div>)}{waiting && <div><p className="q">{waiting}</p><p className="quiet" role="status">Checking the feedback…</p></div>}<div ref={end} /></div>
    {data && !data.length && !waiting && <div className="ideas">{IDEAS.map((q) => <button key={q} onClick={() => ask(q)}>{q}</button>)}</div>}<Problem text={act.error} />
    <form className="askbar" onSubmit={(e) => { e.preventDefault(); if (text.trim().length > 1 && !act.busy) void ask(text.trim()); }}><input aria-label="Your question" value={text} maxLength={500} placeholder="Ask about a problem, a feature or a time period" onChange={(e) => setText(e.target.value)} /><button className="primary" disabled={!!act.busy || text.trim().length < 2}>Ask</button></form></div>;
}
