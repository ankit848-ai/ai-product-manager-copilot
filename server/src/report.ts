/** Copies a masked snapshot to PostgreSQL after changes. MongoDB stays the main record, so a failed copy never blocks work. */
import type { Types } from "mongoose";
import { ai } from "./ai.ts";
import { roadmap } from "./roadmap.ts";
import { Analytics, Doc, FeatureRequest, Feedback, Priority, Theme, Workspace } from "./models.ts";

const fresh = new Set<string>(); // workspaces whose copy is up to date
const timers = new Map<string, NodeJS.Timeout>();

export function touch(workspaceId: Types.ObjectId) {
  const id = String(workspaceId);
  fresh.delete(id);
  clearTimeout(timers.get(id));
  const t = setTimeout(() => { timers.delete(id); sync(workspaceId).catch((err) => console.warn("Report copy skipped:", (err as Error).message)); }, 1500);
  t.unref();
  timers.set(id, t);
}

async function sync(workspaceId: Types.ObjectId) {
  const id = String(workspaceId), where = { workspaceId };
  fresh.add(id); // a change during the copy clears this again
  try {
    const [ws, feedback, themes, requests, priorities, docs, metrics, plan] = await Promise.all([Workspace.findById(workspaceId, "name").lean(), Feedback.find(where).lean(), Theme.find(where).lean(), FeatureRequest.find(where).lean(), Priority.find(where).lean(), Doc.find({ ...where, type: { $ne: "Summary" } }, "title status version").lean(), Analytics.find(where).lean(), roadmap(workspaceId)]);
    const group = (kind: string) => (g: (typeof themes)[number]) => ({ id: String(g._id), kind, name: g.name, mentions: g.mentions ?? 0, customers: g.uniqueCustomers ?? null, negative: g.sentiment?.negative ?? 0, neutral: g.sentiment?.neutral ?? 0, positive: g.sentiment?.positive ?? 0, trend: g.trend?.direction ?? null });
    await ai(`/report/${id}`, {
      name: ws?.name ?? "",
      feedback: feedback.map((f) => ({ id: String(f._id), ref: f.ref, text: f.rawText, source: f.source ?? null, customer_id: f.customerId ?? null, category: f.category, sentiment: f.sentiment, rating: f.rating ?? null, day: f.date?.toISOString() ?? null })),
      themes: [...themes.map(group("pain_point")), ...requests.map(group("feature_request"))],
      priorities: priorities.map((p) => {
        const set = Object.fromEntries(Object.entries(p.overrides ?? {}).filter(([, v]) => typeof v === "number"));
        const n = { reach: 0, impact: 0, confidence: 0, effort: 0, ...p.inputs, ...set };
        return { item_id: String(p.itemId), name: p.name, kind: p.kind, framework: p.framework, score: p.score ?? 0, reach: n.reach, impact: n.impact, confidence: n.confidence, effort: n.effort, decision: p.decision, reasoning: p.reasoning ?? "" };
      }),
      prds: docs.map((d) => ({ id: String(d._id), title: d.title, status: d.status, version: d.version })),
      roadmap: plan.items.map((i, position) => ({ item_id: i.itemId, name: i.name, phase: i.phase, position, start: i.start.toISOString().slice(0, 10), end: i.end.toISOString().slice(0, 10), decision: i.decision })),
      metrics: metrics.map((m) => ({ feature: m.feature, metric: m.metric, value: m.value, period: m.period })),
    }, "PUT");
  } catch (err) { fresh.delete(id); throw err; }
}

export async function report(workspaceId: Types.ObjectId) {
  if (!fresh.has(String(workspaceId))) await sync(workspaceId);
  return ai<Record<string, unknown>>(`/report/${workspaceId}`);
}
