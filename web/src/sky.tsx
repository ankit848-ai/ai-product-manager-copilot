/** Themes as constellations. Every star is a real feedback item: click it to read what the customer wrote. */
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { reach, type Sentiment, type SkyData, type Star } from "./api.ts";
import { EvidenceContext } from "./ui.tsx";

type Point = Star & { x: number; y: number };
const seed = (t: string) => { let h = 2166136261; for (const c of t) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ (h >>> 13)) >>> 0) / 4294967296; };

/** A different shape per sentiment, so colour is never the only clue. */
function shape(mood: Sentiment, x: number, y: number, r: number) {
  if (mood === "neutral") return `M${x - r * 0.72} ${y}a${r * 0.72} ${r * 0.72} 0 1 0 ${r * 1.44} 0a${r * 0.72} ${r * 0.72} 0 1 0 ${-r * 1.44} 0Z`;
  if (mood === "positive") return `M${x} ${y - r}L${x + r} ${y}L${x} ${y + r}L${x - r} ${y}Z`;
  const k = r * 1.35, i = r * 0.38;
  return `M${x} ${y - k}L${x + i} ${y - i}L${x + k} ${y}L${x + i} ${y + i}L${x} ${y + k}L${x - i} ${y + i}L${x - k} ${y}L${x - i} ${y - i}Z`;
}

/** Joins stars by their nearest neighbours, which gives each theme its own figure. */
function thread(p: Point[]) {
  const nodes = p.length <= 24 ? p : Array.from({ length: 24 }, (_, n) => p[Math.floor((n * p.length) / 24)]);
  const done = nodes.slice(0, 1), left = nodes.slice(1);
  let path = "";
  while (left.length) {
    let best = { d: Infinity, a: done[0], i: 0 };
    for (const a of done) left.forEach((b, i) => { const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2; if (d < best.d) best = { d, a, i }; });
    const [b] = left.splice(best.i, 1);
    path += `M${best.a.x} ${best.a.y}L${b.x} ${b.y}`;
    done.push(b);
  }
  return path;
}

export function Sky({ data, height, still }: { data: SkyData; height?: number; still?: boolean }) {
  const open = useContext(EvidenceContext), box = useRef<HTMLDivElement>(null), [w, setW] = useState(0), [say, setSay] = useState<Point | null>(null), [fresh, setFresh] = useState(!still);
  useEffect(() => { const t = setTimeout(() => setFresh(false), 1900); return () => clearTimeout(t); }, []); // the entrance plays once
  useEffect(() => { const o = new ResizeObserver(([e]) => { const n = Math.round(e.contentRect.width); if (n) setW(n); }); o.observe(box.current!); return () => o.disconnect(); }, []);
  const map = useMemo(() => {
    const n = data.groups.length, rows = Math.max(1, Math.ceil(n / (w > 1000 ? 5 : w > 720 ? 4 : w > 520 ? 3 : 2))), cols = Math.max(1, Math.ceil(n / rows)), H = height ?? Math.max(300, rows * (w > 720 ? 232 : 205) + 20);
    const cellH = H / rows, most = Math.max(...data.groups.map((g) => g.stars.length), 1);
    const groups = data.groups.map((g, i) => {
      const row = Math.floor(i / cols), inRow = row === rows - 1 ? n - row * cols : cols, cellW = w / inRow, rnd = seed(g._id);
      const cx = cellW * ((i % cols) + 0.5) + (rnd() - 0.5) * cellW * 0.12, R = Math.max(26, Math.min(cellW / 2 - 14, (cellH - 78) / 2, 105)) * (0.62 + 0.38 * Math.sqrt(g.stars.length / most));
      const cy = cellH * row + (cellH - 50) / 2 + (i % 2 ? 7 : -3), turn = rnd() * 6.28;
      const stars = g.stars.map((s, k): Point => { const d = R * Math.sqrt((k + 0.6) / g.stars.length) * (0.86 + rnd() * 0.24), a = turn + k * 2.39996 + (rnd() - 0.5) * 0.5; return { ...s, x: Math.round(cx + Math.cos(a) * d * 1.18), y: Math.round(cy + Math.sin(a) * d * 0.92) }; });
      return { ...g, cx, label: Math.min(H - 48, Math.max(...stars.map((s) => s.y), cy) + 13), stars, path: thread(stars) };
    });
    const dust = data.others.map((s): Point => { const rnd = seed(s.id); let x = 0, y = 0;
      for (let t = 0; t < 8; t++) { x = Math.round(8 + rnd() * (w - 16)); y = Math.round(8 + rnd() * (H - 16)); if (!groups.some((g) => Math.abs(x - g.cx) < 120 && y > g.label - 6 && y < g.label + 46)) break; } // keep labels clear
      return { ...s, x, y }; });
    return { H, groups, dust };
  }, [data, w, height]);
  const act = (s: Point) => (still ? {} : { onMouseEnter: () => setSay(s), onMouseLeave: () => setSay(null), onClick: () => { setSay(null); open?.({ title: `Feedback ${s.ref}`, ids: [s.id] }); } });
  const sampled = data.groups.some((g) => g.stars.length < g.mentions);
  return <section className="sky" aria-label="Map of themes">
    <div ref={box} className={still ? "still" : fresh ? "fresh" : ""} style={{ position: "relative", height: map.H }}>
      {w > 0 && <svg viewBox={`0 0 ${w} ${map.H}`} height={map.H} aria-hidden>
        <g className="dust">{map.dust.map((s) => <path key={s.id} className={`star ${s.mood}`} d={shape(s.mood, s.x, s.y, 2.3)} {...act(s)} />)}</g>
        {map.groups.map((g, i) => <g key={g._id} className={`constellation ${g.kind === "feature_request" ? "request" : ""}`} style={{ animationDelay: `${i * 90}ms` }}><path className="thread" d={g.path} />{g.stars.map((s) => <g key={s.id}><path className={`star ${s.mood}`} d={shape(s.mood, s.x, s.y, 5)} {...act(s)} /><circle className="hit" cx={s.x} cy={s.y} r={9} {...act(s)} /></g>)}</g>)}
      </svg>}
      {w > 0 && map.groups.map((g) => { const at = { left: g.cx, top: g.label }, inner = <>{g.name}<small>{g.kind === "feature_request" ? "Requested: " : ""}{reach(g)}</small></>; return still ? <span key={g._id} className="name" style={at}>{inner}</span> : <button key={g._id} className="name" style={at} onClick={() => open?.({ title: g.name, group: g._id })}>{inner}</button>; })}
      {say && <p className="say" style={{ left: Math.min(w - 140, Math.max(140, say.x)), top: say.y < 90 ? say.y + 105 : say.y }}>“{say.text}{say.text.length >= 110 ? "…" : ""}”</p>}
    </div>
    {!still && <p className="key">{(["negative", "neutral", "positive"] as const).map((m) => <span key={m}><svg viewBox="0 0 16 16"><path className={`star ${m}`} d={shape(m, 8, 8, 5)} /></svg>{m[0].toUpperCase() + m.slice(1)}</span>)}<span>Dashed lines are feature requests</span><span>Each star is one piece of feedback{sampled ? ", sampled in large themes" : ""}. {data.otherCount > 0 && "Faint stars are outside these themes. "}Click one to read it.</span></p>}
  </section>;
}

const say = (name: string, mentions: number, uniqueCustomers: number, bad: number): SkyData["groups"][number] => ({ _id: name, name, kind: "pain_point", mentions, uniqueCustomers, stars: Array.from({ length: mentions }, (_, n) => ({ id: name + n, ref: "", text: "", mood: n < bad ? "negative" : n % 3 ? "neutral" : "positive" })) });
/** Decoration for the sign-in page, using the fictional demo product. */
export const SAMPLE: SkyData = { groups: [say("Sync loses changes", 16, 16, 14), say("Slow boards", 13, 13, 12), say("Calendar", 8, 8, 1)], others: Array.from({ length: 70 }, (_, n) => ({ id: `dust${n}`, ref: "", text: "", mood: "neutral" })), otherCount: 0 };
