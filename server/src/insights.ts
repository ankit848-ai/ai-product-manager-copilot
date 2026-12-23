import type { Types } from "mongoose";
import { Analytics, FeatureRequest, Feedback, Theme, type FeedbackRow } from "./models.ts";

const DAY = 864e5;
type Item = Pick<FeedbackRow, "customerId" | "sentiment" | "date" | "rating">;
export type Metric = { feature: string; metric: string; value: number; period?: string };
export type Usage = { feature: string; metrics: Record<string, number>; signal: "agrees" | "conflict" | "neutral"; note: string } | null;

export const lastDate = (items: Pick<FeedbackRow, "date">[]) => items.reduce<number | null>((m, i) => (i.date && +i.date > (m ?? 0) ? +i.date : m), null);

/** Size, reach, mood and trend for a group. Unknown customers stay unknown instead of being guessed. */
export function measure(items: Item[], until: number | null) {
  const ids = items.map((i) => i.customerId).filter(Boolean) as string[];
  const counts = new Map<string, number>();
  for (const c of ids) counts.set(c, (counts.get(c) ?? 0) + 1);
  const known = ids.length >= items.length / 2 && ids.length > 0;
  const share = known ? Math.max(...counts.values()) / items.length : null;
  const sentiment = { negative: 0, neutral: 0, positive: 0 };
  for (const i of items) sentiment[i.sentiment as keyof typeof sentiment]++;
  let recent = 0, previous = 0;
  if (until) for (const i of items) if (i.date) { const age = (until - +i.date) / DAY; if (age < 30) recent++; else if (age < 60) previous++; }
  const direction = !until || recent + previous < 4 ? "unknown" : recent >= previous * 1.4 + 1 ? "rising" : previous >= recent * 1.4 + 1 ? "falling" : "steady";
  return { mentions: items.length, uniqueCustomers: known ? counts.size : null, topCustomerShare: share, vocalCustomer: items.length >= 3 && (share ?? 0) >= 0.4, sentiment, trend: { recent, previous, direction } };
}

const stem = (w: string) => w.toLowerCase().replace(/(ing|ed|ies|es|s)$/, "").slice(0, 7);
const words = (t: string) => t.split(/[^\p{L}\d]+/u).filter((w) => w.length > 2).map(stem);

/** Links a metric to a theme when the feature's name appears in the theme's name or main keywords. */
export function linkUsage(group: { name: string; keywords?: string[] | null; mentions?: number | null; vocalCustomer?: boolean | null }, metrics: Metric[], request: boolean): Usage {
  const name = new Set(words(group.name)), keys = new Set((group.keywords ?? []).slice(0, 3).flatMap(words));
  const fit = (f: string) => words(f).reduce((n, w) => n + (name.has(w) ? 3 : keys.has(w) ? 1 : 0), 0) / words(f).length;
  const [feature, best] = [...new Set(metrics.map((m) => m.feature))].map((f) => [f, fit(f)] as const).sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!feature || !best) return null;
  const m = Object.fromEntries(metrics.filter((x) => x.feature === feature).map((x) => [x.metric.toLowerCase().replace(/[\s-]+/g, "_"), x.value]));
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  if (request && m.adoption !== undefined && m.adoption < 0.1) return { feature, metrics: m, signal: "conflict", note: `People ask for this, but only ${pct(m.adoption)} use ${feature.toLowerCase()} today. Check demand before building.` };
  if ((m.drop_off ?? 0) >= 0.25) return { feature, metrics: m, signal: "agrees", note: `Usage data agrees: ${pct(m.drop_off)} drop off at ${feature.toLowerCase()}.` };
  if ((m.tickets ?? 0) >= 100) return { feature, metrics: m, signal: "agrees", note: `Usage data agrees: ${m.tickets} support tickets about ${feature.toLowerCase()}.` };
  if (!request && m.drop_off !== undefined && m.drop_off < 0.05) return { feature, metrics: m, signal: "conflict", note: `People complain about this, but only ${pct(m.drop_off)} drop off at ${feature.toLowerCase()}.` };
  return { feature, metrics: m, signal: "neutral", note: Object.entries(m).map(([k, v]) => `${k.replace("_", " ")} ${v <= 1 ? pct(v) : v.toLocaleString("en-IN")}`).join(", ") };
}

export async function groups(workspaceId: Types.ObjectId) {
  const [themes, requests, metrics] = await Promise.all([
    Theme.find({ workspaceId }).sort({ uniqueCustomers: -1, mentions: -1 }).lean(), FeatureRequest.find({ workspaceId }).sort({ uniqueCustomers: -1, mentions: -1 }).lean(), Analytics.find({ workspaceId }).lean()]);
  const m = metrics as unknown as Metric[];
  const shape = (kind: "pain_point" | "feature_request") => (g: (typeof themes)[number]) => ({ ...g, kind, usage: linkUsage(g as never, m, kind === "feature_request") });
  return { themes: themes.map(shape("pain_point")), requests: requests.map(shape("feature_request")), metrics: m };
}

export async function dashboard(ws: { _id: Types.ObjectId }) {
  const [items, all] = await Promise.all([Feedback.find({ workspaceId: ws._id }, "sentiment category source date customerId rating rawText ref needsReview").lean(), groups(ws._id)]);
  const tally = (key: "sentiment" | "category" | "source") => Object.entries(items.reduce<Record<string, number>>((o, i) => ((o[i[key] ?? "Unknown"] = (o[i[key] ?? "Unknown"] ?? 0) + 1), o), {})).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  const customers = new Set(items.map((i) => i.customerId).filter(Boolean));
  const dated = items.filter((i) => i.date);
  const weeks: { week: string; negative: number; neutral: number; positive: number }[] = [];
  if (dated.length) {
    const monday = (d: number) => { const x = new Date(d); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate()) - ((x.getUTCDay() + 6) % 7) * DAY; };
    const end = monday(lastDate(dated)!), start = Math.max(monday(Math.min(...dated.map((i) => +i.date!))), end - 15 * 7 * DAY);
    for (let w = start; w <= end; w += 7 * DAY) weeks.push({ week: new Date(w).toISOString().slice(0, 10), negative: 0, neutral: 0, positive: 0 });
    for (const i of dated) { const n = (monday(+i.date!) - start) / (7 * DAY); if (weeks[n]) weeks[n][i.sentiment as "negative"]++; }
  }
  const heard = [...all.themes, ...all.requests].filter((g) => (g.mentions ?? 0) > 3).map((g) => g.usage?.feature);
  const quiet = all.metrics.filter((m) => /drop.?off/i.test(m.metric) && m.value >= 0.3 && !heard.includes(m.feature)).map((m) => ({ feature: m.feature, dropOff: m.value }));
  const quoted = new Map(items.map((i) => [String(i._id), { id: String(i._id), ref: i.ref, text: i.rawText }]));
  const withQuote = (g: (typeof all.themes)[number]) => ({ ...g, feedbackIds: undefined, quote: quoted.get(String(g.exampleIds[0])) ?? quoted.get(String(g.feedbackIds[0])) ?? null });
  // The dashboard draws one star per feedback item. Large groups are sampled evenly, and the page says so.
  const byId = new Map(items.map((i) => [String(i._id), i])), STARS = 48;
  const star = (id: string) => { const f = byId.get(id); return f && { id, ref: f.ref, mood: f.sentiment, text: f.rawText.slice(0, 110) }; };
  const pick = <T,>(list: T[], max: number) => (list.length <= max ? list : Array.from({ length: max }, (_, n) => list[Math.floor((n * list.length) / max)]));
  const mapped = [...all.themes.slice(0, 6), ...all.requests.slice(0, 3)];
  const inside = new Set(mapped.flatMap((g) => g.feedbackIds.map(String)));
  const sky = {
    groups: mapped.map((g) => ({ _id: String(g._id), name: g.name, kind: g.kind, mentions: g.mentions, uniqueCustomers: g.uniqueCustomers, stars: pick(g.feedbackIds.map(String), STARS).map(star).filter(Boolean) })),
    others: pick(items.filter((i) => !inside.has(String(i._id))), 130).map((i) => star(String(i._id))), otherCount: items.length - inside.size,
  };
  return {
    sky, total: items.length, customers: customers.size || null, undated: items.length - dated.length, needsReview: items.filter((i) => i.needsReview).length,
    sentiment: { negative: 0, neutral: 0, positive: 0, ...Object.fromEntries(tally("sentiment").map((t) => [t.name, t.count])) }, categories: tally("category"), sources: tally("source"), weeks,
    themes: all.themes.slice(0, 6).map(withQuote), requests: all.requests.slice(0, 5).map(withQuote), quiet,
  };
}
