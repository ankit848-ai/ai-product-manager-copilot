/** The roadmap: the Python agent proposes, the PM arranges, and dates follow from the order, the effort and the team size. */
import type { Types } from "mongoose";
import { ai } from "./ai.ts";
import { HttpError } from "./http.ts";
import { Doc, FeatureRequest, Priority, RoadmapItem, Theme, Workspace } from "./models.ts";
import type { Inputs } from "./priorities.ts";
import { touch } from "./report.ts";

export const PHASES = ["Now", "Next", "Later"] as const;
export type Phase = (typeof PHASES)[number];
export const LIMIT: Record<Phase, number | null> = { Now: 4, Next: 8, Later: null }; // weeks of work that fit in each period
const DAY = 864e5;
export const today = () => new Date(new Date().toISOString().slice(0, 10));

export type Planned = { phase: Phase; effort: number };
/** Each item starts when the one before it ends. The last day is included, so a one-week item starting on Monday ends on Sunday. */
export function schedule<T extends Planned>(items: T[], start: Date, team: number) {
  let day = 0;
  const rows = PHASES.flatMap((p) => items.filter((i) => i.phase === p)).map((i) => {
    const weeks = Math.round((i.effort / team) * 10) / 10, days = Math.max(1, Math.round((i.effort / team) * 7));
    const row = { ...i, weeks, start: new Date(+start + day * DAY), end: new Date(+start + (day + days - 1) * DAY) };
    day += days;
    return row;
  });
  const load = Object.fromEntries(PHASES.map((p) => [p, Math.round(rows.filter((r) => r.phase === p).reduce((n, r) => n + r.effort / team, 0) * 10) / 10])) as Record<Phase, number>;
  return { rows, load };
}

async function candidates(workspaceId: Types.ObjectId) {
  const [rows, themes, requests, prds] = await Promise.all([Priority.find({ workspaceId }).sort({ score: -1, name: 1 }).lean(), Theme.find({ workspaceId }).lean(), FeatureRequest.find({ workspaceId }).lean(), Doc.find({ workspaceId, type: { $ne: "Summary" } }, "featureId status").sort({ updatedAt: 1 }).lean()]);
  const groups = new Map([...themes, ...requests].map((g) => [String(g._id), g])), docs = new Map(prds.map((d) => [String(d.featureId), { id: String(d._id), status: d.status }]));
  return rows.flatMap((p) => {
    const g = groups.get(String(p.itemId));
    if (!g) return [];
    const mine = p.overrides?.effort;
    return [{ itemId: String(p.itemId), name: g.name, kind: p.kind, score: p.score ?? 0, decision: p.decision, effort: (typeof mine === "number" ? mine : (p.inputs as Inputs).effort) || 1, effortSet: typeof mine === "number", mentions: g.mentions ?? 0, customers: g.uniqueCustomers ?? null, trend: g.trend?.direction ?? null, severity: g.severity?.level ?? null, prd: docs.get(String(p.itemId)) ?? null }];
  });
}

export async function roadmap(workspaceId: Types.ObjectId) {
  const [ws, saved, all] = await Promise.all([Workspace.findById(workspaceId, "roadmap").lean(), RoadmapItem.find({ workspaceId }).sort({ order: 1 }).lean(), candidates(workspaceId)]);
  const team = ws?.roadmap?.teamSize ?? 2, start = ws?.roadmap?.startDate ?? today(), by = new Map(all.map((c) => [c.itemId, c]));
  const items = saved.flatMap((r) => { const c = by.get(String(r.featureId)); return c && c.decision !== "Rejected" ? [{ ...c, phase: r.phase as Phase, reason: r.reason ?? "", moved: r.moved }] : []; });
  const { rows, load } = schedule(items, start, team), used = new Set(items.map((i) => i.itemId));
  const guessed = rows.filter((r) => !r.effortSet).length, waiting = rows.filter((r) => r.decision !== "Approved").length;
  const warnings = [
    ...PHASES.filter((p) => LIMIT[p] !== null && load[p] > LIMIT[p]! + 0.05 && rows.filter((r) => r.phase === p).length > 1).map((p) => `“${p}” holds ${load[p]} weeks of work, but the period is ${LIMIT[p]} weeks. Move something later or add people.`),
    ...(guessed ? [`${guessed} of ${rows.length} items use a placeholder effort. Enter real estimates to get useful dates.`] : []),
    ...(waiting ? [`${waiting} of ${rows.length} items are not approved yet.`] : [])];
  return { teamSize: team, startDate: start, items: rows, load, limit: LIMIT, warnings, missing: all.filter((c) => !used.has(c.itemId)).map(({ itemId, name, score, decision }) => ({ itemId, name, score, decision })) };
}
export type Roadmap = Awaited<ReturnType<typeof roadmap>>;

/** Dates are saved too, so reports and the SRS schema have them. */
async function saveDates(workspaceId: Types.ObjectId) {
  const { items } = await roadmap(workspaceId);
  if (items.length) await RoadmapItem.bulkWrite(items.map((i, order) => ({ updateOne: { filter: { workspaceId, featureId: i.itemId }, update: { $set: { startDate: i.start, endDate: i.end, order } } } })) as never);
  touch(workspaceId);
}

export async function propose(workspaceId: Types.ObjectId) {
  const all = await candidates(workspaceId);
  if (!all.length) throw new HttpError(400, "There is nothing to plan yet. Upload feedback first.");
  if (all.every((c) => c.decision === "Rejected")) throw new HttpError(400, "Every item was rejected, so there is nothing to plan.");
  const ws = await Workspace.findById(workspaceId, "roadmap").lean();
  const plan = await ai<{ itemId: string; phase: Phase; order: number; reason: string }[]>("/roadmap", { workspaceId: String(workspaceId), team: ws?.roadmap?.teamSize ?? 2, items: all.map(({ prd: _p, kind: _k, ...c }) => c) });
  await RoadmapItem.deleteMany({ workspaceId });
  await RoadmapItem.insertMany(plan.map((p) => ({ workspaceId, featureId: p.itemId, phase: p.phase, order: p.order, reason: p.reason })));
  if (!ws?.roadmap?.startDate) await Workspace.updateOne({ _id: workspaceId }, { "roadmap.startDate": today() });
  await saveDates(workspaceId);
}

/** Saves the PM's own arrangement. Items left out are taken off the roadmap. */
export async function arrange(workspaceId: Types.ObjectId, items: { itemId: string; phase: Phase }[]) {
  if (new Set(items.map((i) => i.itemId)).size !== items.length) throw new HttpError(400, "An item can only be on the roadmap once.");
  const ok = new Map((await candidates(workspaceId)).map((c) => [c.itemId, c]));
  for (const i of items) {
    const c = ok.get(i.itemId);
    if (!c) throw new HttpError(400, "One of these items no longer exists. Refresh the page.");
    if (c.decision === "Rejected") throw new HttpError(400, `“${c.name}” was rejected. Change the decision before planning it.`);
  }
  const before = new Map((await RoadmapItem.find({ workspaceId }).lean()).map((r) => [String(r.featureId), r]));
  await RoadmapItem.deleteMany({ workspaceId, featureId: { $nin: items.map((i) => i.itemId) } });
  if (items.length) await RoadmapItem.bulkWrite(items.map((i, order) => {
    const old = before.get(i.itemId), moved = old ? old.moved || old.phase !== i.phase : true;
    return { updateOne: { filter: { workspaceId, featureId: i.itemId }, update: { $set: { phase: i.phase, order, moved, ...(moved && !old?.moved && { reason: old ? `You moved this from ${old.phase} to ${i.phase}.` : "You added this." }) } }, upsert: true } };
  }) as never);
  await saveDates(workspaceId);
}

export async function settings(workspaceId: Types.ObjectId, b: { teamSize?: number; startDate?: string }) {
  await Workspace.updateOne({ _id: workspaceId }, { ...(b.teamSize !== undefined && { "roadmap.teamSize": b.teamSize }), ...(b.startDate && { "roadmap.startDate": new Date(b.startDate) }) });
  await saveDates(workspaceId);
}
