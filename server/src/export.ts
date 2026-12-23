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

export function toPdf(prd: Prd, meta: string, sources: Map<string, Source>): Promise<Buffer> {
  const { cite, used } = lines(prd, sources);
  // The built-in PDF fonts cover Western text only. Anything else is shown as "?" and stays intact in the Markdown export.
  const plain = (t: string) => t.replace(/₹/g, "Rs ").replace(/[^\x20-\x7E\u00A0-\u00FF–—‘’“”…•€]/g, "?").trim();
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: "A4", margins: { top: 60, bottom: 60, left: 62, right: 62 }, info: { Title: plain(prd.title) } });
    const parts: Buffer[] = [];
    pdf.on("data", (d: Buffer) => parts.push(d)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject);
    const heading = (t: string) => { if (pdf.y > 700) pdf.addPage(); pdf.moveDown(0.9).font("Helvetica-Bold").fontSize(14).fillColor("#0d3b3f").text(t).moveDown(0.3); };
    const body = (t: string, note = "", indent = 0) => { pdf.font("Helvetica").fontSize(11).fillColor("#1d2b2c").text(plain(t), 62 + indent, pdf.y, { width: 471 - indent, continued: !!note, lineGap: 2 }); if (note) pdf.font("Helvetica-Oblique").fillColor("#5b6d6e").text(" " + plain(note)); pdf.x = 62; pdf.moveDown(0.35); };
    pdf.font("Helvetica-Bold").fontSize(21).fillColor("#0d3b3f").text(plain(prd.title)).moveDown(0.3).font("Helvetica").fontSize(10).fillColor("#5b6d6e").text(plain(meta));
    for (const [key, title] of SECTIONS) if (prd[key].length) { heading(title); for (const c of prd[key]) body(`• ${"priority" in c ? `${c.id} (${c.priority}). ` : ""}${c.text}`, cite(c)); }
    heading("User stories");
    for (const s of prd.stories) { if (pdf.y > 690) pdf.addPage(); pdf.font("Helvetica-Bold").fontSize(11.5).fillColor("#1d2b2c").text(`${s.id}: ${plain(s.title)}`).moveDown(0.2); body(s.story, cite(s)); for (const c of s.criteria) body(`Given ${c.given}, when ${c.when}, then ${c.then}.`, "", 14); pdf.moveDown(0.3); }
    heading("Source feedback");
    for (const u of used) body(`${u.ref}: ${u.text}`);
    pdf.end();
  });
}
