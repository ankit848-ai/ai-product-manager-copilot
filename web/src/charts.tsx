import { useState } from "react";
import type { Count, Dashboard, Sentiment } from "./api.ts";

const MOODS: Sentiment[] = ["negative", "neutral", "positive"];
const NAME = { negative: "Negative", neutral: "Neutral", positive: "Positive" };
const short = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const Legend = () => <ul className="legend">{MOODS.map((m) => <li key={m}><i className={m} />{NAME[m]}</li>)}</ul>;

/** Share of negative, neutral and positive feedback in one bar. */
export function MoodBar({ value, label }: { value: Record<Sentiment, number>; label: string }) {
  const total = MOODS.reduce((n, m) => n + value[m], 0) || 1;
  const text = MOODS.map((m) => `${value[m]} ${m}`).join(", ");
  return <div className="moodbar" role="img" aria-label={`${label}: ${text}`} title={text}>{MOODS.map((m) => value[m] > 0 && <i key={m} className={m} style={{ flexGrow: value[m] / total }} />)}</div>;
}

export function Weekly({ weeks }: { weeks: Dashboard["weeks"] }) {
  const [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false);
  const W = 640, H = 220, L = 30, B = 26, T = 10;
  const top = Math.max(...weeks.map((w) => w.negative + w.neutral + w.positive), 1);
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => top / s <= 4) ?? 10000, max = Math.ceil(top / step) * step;
  const slot = (W - L) / weeks.length, bar = Math.min(24, slot * 0.62), y = (v: number) => T + (H - T - B) * (1 - v / max);
  const every = Math.ceil(weeks.length / 7), w = at !== null ? weeks[at] : null;
  if (table) return <><div className="scroll"><table><thead><tr><th>Week of</th>{MOODS.map((m) => <th key={m} className="num">{NAME[m]}</th>)}</tr></thead><tbody>{weeks.map((x) => <tr key={x.week}><td>{short(x.week)}</td>{MOODS.map((m) => <td key={m} className="num">{x[m]}</td>)}</tr>)}</tbody></table></div><button className="link" onClick={() => setTable(false)}>Show chart</button></>;
  return <div className="weekly" onMouseLeave={() => setAt(null)}>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Feedback items per week by sentiment. Use Show table for the numbers.">
      {Array.from({ length: max / step + 1 }, (_, n) => n * step).map((v) => <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} className="grid" /><text x={L - 6} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
      {weeks.map((k, n) => { let sum = 0; const x = L + slot * n + (slot - bar) / 2, last = [...MOODS].reverse().find((m) => k[m]);
        return <g key={k.week} opacity={at === null || at === n ? 1 : 0.45}>{MOODS.map((m) => { if (!k[m]) return null; const y1 = y(sum + k[m]), h = Math.max(1, y(sum) - y1 - (sum ? 2 : 0)); sum += k[m]; const r = m === last ? Math.min(4, h) : 0; return <path key={m} className={m} d={`M${x} ${y1 + h}V${y1 + r}q0 ${-r} ${r} ${-r}H${x + bar - r}q${r} 0 ${r} ${r}V${y1 + h}Z`} />; })}
          {n % every === 0 && <text x={x + bar / 2} y={H - 8} textAnchor="middle">{short(k.week)}</text>}<rect x={L + slot * n} y={T} width={slot} height={H - T - B} fill="transparent" onMouseEnter={() => setAt(n)} /></g>; })}
    </svg>
    {w && <div className="tip" style={{ left: `${Math.min(78, Math.max(4, ((L + slot * (at! + 0.5)) / W) * 100 - 10))}%` }}><b>Week of {short(w.week)}</b>{[...MOODS].reverse().map((m) => <span key={m}><i className={m} />{NAME[m]} <em>{w[m]}</em></span>)}</div>}
    <button className="link" onClick={() => setTable(true)}>Show table</button>
  </div>;
}

export function Bars({ rows, onPick }: { rows: Count[]; onPick?: (name: string) => void }) {
  const max = Math.max(...rows.map((r) => r.count), 1);
  return <ul className="bars">{rows.map((r) => { const inner = <><span>{r.name}</span><b>{r.count.toLocaleString("en-IN")}</b><i><i style={{ width: `${(r.count / max) * 100}%` }} /></i></>; return <li key={r.name}>{onPick ? <button onClick={() => onPick(r.name)} title={`See ${r.name}`}>{inner}</button> : <div>{inner}</div>}</li>; })}</ul>;
}
