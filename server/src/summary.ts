/** The executive summary. Express gathers the counted facts, the Python agent writes, and every citation is checked again here. */
import type { Types } from "mongoose";
import { ai } from "./ai.ts";
import type { Claim, Summary } from "./export.ts";
import { HttpError } from "./http.ts";
import { groups } from "./insights.ts";
import { Feedback, Priority, type WorkspaceDoc } from "./models.ts";
import { roadmap } from "./roadmap.ts";

export const PARTS = ["overview", "problems", "requests", "recommendations", "roadmap", "risks"] as const;
export const date = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const moods = { negative: 0, neutral: 0, positive: 0 };

export async function writeSummary(ws: WorkspaceDoc) {
  const workspaceId = ws._id as Types.ObjectId;
  const [items, all, ranked, plan] = await Promise.all([Feedback.find({ workspaceId }, "sentiment customerId ref rawText date").lean(), groups(workspaceId), Priority.find({ workspaceId }).sort({ score: -1 }).limit(8).lean(), roadmap(workspaceId)]);
  if (!items.length) throw new HttpError(400, "There is no feedback to summarise yet. Upload some first.");
  const byId = new Map(items.map((i) => [String(i._id), i])), sentiment = { ...moods };
  for (const i of items) sentiment[i.sentiment as keyof typeof moods]++;
  const customers = new Set(items.map((i) => i.customerId).filter(Boolean)).size || null;
  const brief = (g: (typeof all.themes)[number]) => ({ name: g.name, mentions: g.mentions, customers: g.uniqueCustomers, trend: g.trend?.direction, severity: g.severity?.level ?? null, usage: g.usage && g.usage.signal !== "neutral" ? g.usage.note : null });
  const themes = all.themes.slice(0, 5), requests = all.requests.slice(0, 3), named = [...themes, ...requests];
  const warnings = [
    ...named.filter((g) => g.vocalCustomer).map((g) => `One customer sent ${Math.round((g.topCustomerShare ?? 0) * 100)}% of the comments about “${g.name}”, so demand may be narrow.`),
    ...(customers ? [] : ["The feedback has no customer IDs, so the number of customers is unknown."]),
    "This covers only customers who wrote in, not every customer."];
  const facts = {
    total: items.length, customers, sentiment, themes: themes.map(brief), requests: requests.map(brief), warnings,
    priorities: ranked.map((p) => ({ name: p.name, score: p.score, decision: p.decision })),
    roadmap: plan.items.map((i) => ({ name: i.name, phase: i.phase, start: date(i.start), end: date(i.end), effortSet: i.effortSet, decision: i.decision })),
  };
  const evidence = named.flatMap((g) => [...new Set([...g.exampleIds, ...g.feedbackIds].map(String))].map((i) => byId.get(i)).filter((f) => f !== undefined).slice(0, 4).map((f) => ({ id: String(f._id), ref: f.ref, text: f.rawText, group: g.name })));
  const out = await ai<{ content: Record<(typeof PARTS)[number], Claim[]>; mode: string; llmError: string | null }>("/summary", { workspaceId: String(workspaceId), facts, evidence });
  const dates = items.flatMap((i) => (i.date ? [+i.date] : []));
  const content: Summary = { title: `${ws.name}: executive summary`, ...out.content, figures: { total: items.length, customers, ...sentiment, from: dates.length ? new Date(dates.reduce((a, b) => Math.min(a, b))) : null, to: dates.length ? new Date(dates.reduce((a, b) => Math.max(a, b))) : null }, plan: plan.items.map((i) => ({ name: i.name, phase: i.phase, start: date(i.start), end: date(i.end), decision: i.decision! })) };
  return { content, mode: out.mode, llmError: out.llmError };
}

export async function checkClaims(workspaceId: Types.ObjectId, content: Summary): Promise<string[]> {
  const claims = PARTS.flatMap((p) => content[p]);
  const real = new Set((await Feedback.find({ workspaceId, _id: { $in: [...new Set(claims.flatMap((c) => c.citations))] } }, "_id").lean()).map((f) => String(f._id)));
  for (const c of claims) {
    c.citations = c.citations.filter((i) => real.has(i));
    if (!c.citations.length && (c.status === "supported" || c.status === "weak")) c.status = "unsupported";
  }
  return [...real];
}
