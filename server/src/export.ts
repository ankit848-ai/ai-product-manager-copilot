import PDFDocument from "pdfkit";

export type Claim = { text: string; citations: string[]; status: string };
export type Prd = { title: string; problem: Claim[]; users: Claim[]; goals: Claim[]; requirements: (Claim & { id: string; priority: string })[]; metrics: Claim[]; questions: Claim[]; stories: { id: string; title: string; story: string; citations: string[]; status: string; criteria: { given: string; when: string; then: string }[] }[] };
type Source = { ref: string; text: string; source?: string | null; date?: Date | null };
export const SECTIONS = [["problem", "Problem"], ["users", "Who it affects"], ["goals", "Goals"], ["requirements", "Requirements"], ["metrics", "Success metrics"], ["questions", "Open questions"]] as const;
const FLAG: Record<string, string> = { assumption: "Proposal, not from feedback", unsupported: "No evidence cited", weak: "Check: the cited feedback may not say this" };

function lines(prd: Prd, sources: Map<string, Source>) {
  const cite = (c: { citations: string[]; status: string }) => {
    const refs = c.citations.map((i) => sources.get(i)?.ref).filter(Boolean);
    const shown = refs.length > 6 ? `${refs.slice(0, 6).join(", ")} and ${refs.length - 6} more` : refs.join(", ");
    return [shown && `[${shown}]`, FLAG[c.status] && `(${FLAG[c.status]})`].filter(Boolean).join(" ");
  };
  const used = [...new Set([...SECTIONS.flatMap(([k]) => prd[k].flatMap((c) => c.citations)), ...prd.stories.flatMap((s) => s.citations)])].map((i) => sources.get(i)).filter(Boolean) as Source[];
  used.sort((a, b) => Number(a.ref.slice(2)) - Number(b.ref.slice(2)));
  return { cite, used };
}

export function toMarkdown(prd: Prd, meta: string, sources: Map<string, Source>): string {
  const { cite, used } = lines(prd, sources);
  const safe = (t: string) => t.replace(/([\\`*_<>[\]])/g, "\\$1").replace(/\s*\n\s*/g, " ");
  const out = [`# ${safe(prd.title)}`, "", meta, ""];
  for (const [key, title] of SECTIONS) if (prd[key].length) {
    out.push(`## ${title}`, "", ...prd[key].map((c) => `- ${"priority" in c ? `**${c.id} (${c.priority}).** ` : ""}${safe(c.text)} ${cite(c)}`.trimEnd()), "");
  }
  out.push("## User stories", "");
  for (const s of prd.stories) out.push(`### ${s.id}: ${safe(s.title)}`, "", `${safe(s.story)} ${cite(s)}`.trimEnd(), "", ...s.criteria.map((c) => `- **Given** ${safe(c.given)}, **when** ${safe(c.when)}, **then** ${safe(c.then)}.`), "");
  out.push("## Source feedback", "", ...used.map((u) => `- **${u.ref}**: ${safe(u.text)}`), "");
  return out.join("\n");
}

// The built-in PDF fonts cover Western text only. Anything else is shown as "?" and stays intact in the Markdown export.
const plain = (t: string) => t.replace(/₹/g, "Rs ").replace(/[^\x20-\x7E\u00A0-\u00FF–—‘’“”…•€]/g, "?").trim();
type Pdf = ReturnType<typeof page>;
function page(title: string, meta: string) {
  const pdf = new PDFDocument({ size: "A4", margins: { top: 60, bottom: 60, left: 62, right: 62 }, info: { Title: plain(title) } }), parts: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => { pdf.on("data", (d: Buffer) => parts.push(d)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject); });
  const heading = (t: string) => { if (pdf.y > 700) pdf.addPage(); pdf.moveDown(0.9).font("Helvetica-Bold").fontSize(14).fillColor("#174ea6").text(t, 62).moveDown(0.3); };
  const body = (t: string, note = "", indent = 0) => { pdf.font("Helvetica").fontSize(11).fillColor("#1f2937").text(plain(t), 62 + indent, pdf.y, { width: 471 - indent, continued: !!note, lineGap: 2 }); if (note) pdf.font("Helvetica-Oblique").fillColor("#5b6472").text(" " + plain(note)); pdf.x = 62; pdf.moveDown(0.35); };
  pdf.font("Helvetica-Bold").fontSize(21).fillColor("#111827").text(plain(title)).moveDown(0.3).font("Helvetica").fontSize(10).fillColor("#5b6472").text(plain(meta));
  return { pdf, done, heading, body };
}

export function toPdf(prd: Prd, meta: string, sources: Map<string, Source>): Promise<Buffer> {
  const { cite, used } = lines(prd, sources), { pdf, done, heading, body } = page(prd.title, meta);
  for (const [key, title] of SECTIONS) if (prd[key].length) { heading(title); for (const c of prd[key]) body(`• ${"priority" in c ? `${c.id} (${c.priority}). ` : ""}${c.text}`, cite(c)); }
  heading("User stories");
  for (const s of prd.stories) { if (pdf.y > 690) pdf.addPage(); pdf.font("Helvetica-Bold").fontSize(11.5).fillColor("#1f2937").text(`${s.id}: ${plain(s.title)}`).moveDown(0.2); body(s.story, cite(s)); for (const c of s.criteria) body(`Given ${c.given}, when ${c.when}, then ${c.then}.`, "", 14); pdf.moveDown(0.3); }
  heading("Source feedback");
  for (const u of used) body(`${u.ref}: ${u.text}`);
  pdf.end();
  return done;
}

/* ---------- Executive summary ---------- */
export type Summary = { title: string; overview: Claim[]; problems: Claim[]; requests: Claim[]; recommendations: Claim[]; roadmap: Claim[]; risks: Claim[];
  figures: { total: number; customers: number | null; negative: number; neutral: number; positive: number; from: Date | null; to: Date | null }; plan: { name: string; phase: string; start: string; end: string; decision: string }[] };
const PARTS = [["overview", "The short version"], ["problems", "Main problems"], ["requests", "What customers ask for"], ["recommendations", "Decisions needed"], ["roadmap", "Plan"], ["risks", "Limits and risks"]] as const;

function summaryLines(s: Summary, sources: Map<string, Source>) {
  const cite = (c: Claim) => {
    const refs = c.citations.map((i) => sources.get(i)?.ref).filter(Boolean), shown = refs.length > 4 ? `${refs.slice(0, 4).join(", ")} and ${refs.length - 4} more` : refs.join(", ");
    return [shown && `[${shown}]`, c.status === "assumption" ? "(Proposal)" : FLAG[c.status] && `(${FLAG[c.status]})`].filter(Boolean).join(" ");
  };
  const used = [...new Set(PARTS.flatMap(([k]) => s[k].flatMap((c) => c.citations)))].map((i) => sources.get(i)).filter(Boolean) as Source[];
  used.sort((a, b) => Number(a.ref.slice(2)) - Number(b.ref.slice(2)));
  const f = s.figures, pct = (n: number) => `${Math.round((100 * n) / Math.max(1, f.total))}%`;
  return { cite, used, figures: [["Comments", String(f.total)], ["Customers", f.customers === null ? "Unknown" : String(f.customers)], ["Negative", pct(f.negative)], ["Positive", pct(f.positive)]] as [string, string][] };
}

export function summaryMarkdown(s: Summary, meta: string, sources: Map<string, Source>): string {
  const { cite, used, figures } = summaryLines(s, sources), safe = (t: string) => t.replace(/([\\`*_<>[\]|])/g, "\\$1").replace(/\s*\n\s*/g, " ");
  const out = [`# ${safe(s.title)}`, "", meta, "", figures.map(([k, v]) => `**${k}:** ${v}`).join("  \n"), ""];
  for (const [key, title] of PARTS) if (s[key].length) out.push(`## ${title}`, "", ...s[key].map((c) => `- ${safe(c.text)} ${cite(c)}`.trimEnd()), "");
  if (s.plan.length) out.push("## Roadmap dates", "", "| Item | Period | Start | End | Decision |", "|---|---|---|---|---|", ...s.plan.map((p) => `| ${safe(p.name)} | ${p.phase} | ${p.start} | ${p.end} | ${p.decision} |`), "");
  if (used.length) out.push("## Source feedback", "", ...used.map((u) => `- **${u.ref}**: ${safe(u.text)}`), "");
  return out.join("\n");
}

export function summaryPdf(s: Summary, meta: string, sources: Map<string, Source>): Promise<Buffer> {
  const { cite, used, figures } = summaryLines(s, sources), { pdf, done, heading, body } = page(s.title, meta);
  const top = pdf.y + 14;
  figures.forEach(([k, v], n) => { const x = 62 + n * 119; pdf.roundedRect(x, top, 113, 50, 6).fill("#eef3fc"); pdf.font("Helvetica").fontSize(9.5).fillColor("#5b6472").text(k, x + 10, top + 8, { lineBreak: false }); pdf.font("Helvetica-Bold").fontSize(17).fillColor("#111827").text(v, x + 10, top + 23, { lineBreak: false }); });
  pdf.x = 62; pdf.y = top + 54;
  for (const [key, title] of PARTS) if (s[key].length) { heading(title); for (const c of s[key]) body(`• ${c.text}`, cite(c)); }
  if (s.plan.length) table(pdf, heading, s.plan);
  if (used.length) { heading("Source feedback"); for (const u of used) body(`${u.ref}: ${u.text.length > 260 ? u.text.slice(0, 259) + "…" : u.text}`); }
  pdf.end();
  return done;
}
function table(pdf: Pdf["pdf"], heading: Pdf["heading"], plan: Summary["plan"]) {
  heading("Roadmap dates");
  const cols: [string, number, (p: Summary["plan"][number]) => string][] = [["Item", 195, (p) => p.name], ["Period", 52, (p) => p.phase], ["Start", 76, (p) => p.start], ["End", 76, (p) => p.end], ["Decision", 72, (p) => p.decision]];
  const row = (cells: string[], bold = false) => {
    pdf.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(10).fillColor(bold ? "#5b6472" : "#1f2937");
    const h = Math.max(...cells.map((c, n) => pdf.heightOfString(c, { width: cols[n][1] - 8 }))) + 7;
    if (pdf.y + h > 780) pdf.addPage();
    const y = pdf.y; let x = 62;
    cells.forEach((c, n) => { pdf.text(c, x, y + 3, { width: cols[n][1] - 8 }); x += cols[n][1]; });
    pdf.moveTo(62, y + h).lineTo(533, y + h).lineWidth(0.5).stroke("#e1e4ea");
    pdf.x = 62; pdf.y = y + h + 1;
  };
  row(cols.map((c) => c[0]), true);
  for (const p of plan) row(cols.map((c) => plain(c[2](p))));
}
