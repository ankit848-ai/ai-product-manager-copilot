/** Scoring is plain arithmetic on visible inputs, so a PM can check or change every number. */
import type { Types } from "mongoose";
import { Analytics, FeatureRequest, Priority, Theme, Workspace, type Kind } from "./models.ts";
import { linkUsage, type Metric, type Usage } from "./insights.ts";
import { touch } from "./report.ts";

export type Inputs = { reach: number; impact: number; confidence: number; effort: number };
export type Weights = Inputs;
export type Framework = "RICE" | "Impact vs Effort" | "Custom";
type Group = { name: string; keywords?: string[] | null; mentions?: number | null; uniqueCustomers?: number | null; vocalCustomer?: boolean | null; topCustomerShare?: number | null; sentiment?: { negative?: number | null } | null; trend?: { direction?: string | null } | null; severity?: { level?: string | null; note?: string | null } | null };

export const EFFORT_GUESS = 3;

/** Starting values with the reason for each. Reach counts people, so one loud customer cannot lift a theme. */
export function estimate(g: Group, kind: Kind, usage: Usage): { inputs: Inputs; notes: string[] } {
  const mentions = g.mentions ?? 0, notes: string[] = [];
  const reach = g.uniqueCustomers ?? mentions;
  notes.push(g.uniqueCustomers != null ? `Reach is ${reach} different customers from ${mentions} items.` : `Reach is ${mentions} items, because the import has no customer IDs.`);
  const bad = (g.sentiment?.negative ?? 0) / Math.max(1, mentions);
  let impact = kind === "feature_request" ? 1 : bad >= 0.75 ? 2 : bad >= 0.4 ? 1.5 : 1;
  notes.push(kind === "feature_request" ? "Impact starts at 1 for a request." : `Impact starts at ${impact}, as ${Math.round(bad * 100)}% of items are negative.`);
  if (g.severity?.level === "high") { impact = Math.min(3, impact + 0.5); notes.push(`Impact is raised by 0.5, as this is severe: ${g.severity.note}`); }
  let confidence = g.uniqueCustomers != null ? 80 : 50;
  if (usage?.signal === "agrees") { impact = Math.min(3, impact + 0.5); confidence = Math.min(100, confidence + 20); notes.push(usage.note); }
  if (usage?.signal === "conflict") { impact = Math.max(0.5, impact - 0.5); confidence = Math.min(confidence, 50); notes.push(usage.note); }
  if (g.vocalCustomer) { confidence = Math.min(confidence, 50); notes.push(`One customer sent ${Math.round((g.topCustomerShare ?? 0) * 100)}% of this, so confidence is capped at 50%.`); }
  if (g.trend?.direction === "rising") notes.push("Mentions are rising.");
  notes.push(`Effort of ${EFFORT_GUESS} person-weeks is a placeholder until engineering estimates it.`);
  return { inputs: { reach, impact, confidence, effort: EFFORT_GUESS }, notes };
}

export function score(i: Inputs, framework: Framework, weights: Weights, max: { reach: number; effort: number }): number {
  if (framework === "RICE") return round((i.reach * i.impact * (i.confidence / 100)) / i.effort);
  if (framework === "Impact vs Effort") return round(i.impact / i.effort, 2);
  const total = weights.reach + weights.impact + weights.confidence + weights.effort || 1;
  return round((100 * (weights.reach * (i.reach / Math.max(1, max.reach)) + weights.impact * (i.impact / 3) + weights.confidence * (i.confidence / 100) + weights.effort * (1 - i.effort / (max.effort + 1)))) / total);
}
const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

export function formula(i: Inputs, framework: Framework, s: number): string {
  if (framework === "RICE") return `${i.reach} reach × ${i.impact} impact × ${i.confidence}% confidence ÷ ${i.effort} weeks = ${s}`;
  if (framework === "Impact vs Effort") return `${i.impact} impact ÷ ${i.effort} weeks = ${s}`;
  return `Weighted score ${s} out of 100, from reach ${i.reach}, impact ${i.impact}, confidence ${i.confidence}% and effort ${i.effort} weeks`;
}

/** Recalculates every score. PM overrides win over estimates and are never replaced. */
export async function rescore(workspaceId: Types.ObjectId) {
  const ws = await Workspace.findById(workspaceId);
  if (!ws) return;
  const [themes, requests, metrics, existing] = await Promise.all([Theme.find({ workspaceId }).lean(), FeatureRequest.find({ workspaceId }).lean(), Analytics.find({ workspaceId }).lean(), Priority.find({ workspaceId }).lean()]);
  const saved = new Map(existing.map((p) => [String(p.itemId), p]));
  const rows = [...themes.map((g) => ({ g, kind: "pain_point" as Kind })), ...requests.map((g) => ({ g, kind: "feature_request" as Kind }))].map(({ g, kind }) => {
    const { inputs, notes } = estimate(g as Group, kind, linkUsage(g as never, metrics as unknown as Metric[], kind === "feature_request"));
    const o = Object.fromEntries(Object.entries(saved.get(String(g._id))?.overrides ?? {}).filter(([, v]) => typeof v === "number")) as Partial<Inputs>;
    const changed = Object.keys(o);
    if (o.effort !== undefined) notes.pop();
    if (changed.length) notes.push(`The PM set ${changed.join(", ")}.`);
    return { g, kind, base: inputs, final: { ...inputs, ...o }, notes };
  });
  const max = { reach: Math.max(1, ...rows.map((r) => r.final.reach)), effort: Math.max(1, ...rows.map((r) => r.final.effort)) };
  const framework = ws.framework as Framework, weights = ws.toObject().weights as Weights;
  await Priority.deleteMany({ workspaceId, itemId: { $nin: rows.map((r) => r.g._id) } });
  if (rows.length) await Priority.bulkWrite(rows.map((r) => ({
    updateOne: { filter: { workspaceId: ws._id, itemId: r.g._id }, upsert: true, update: { $set: { kind: r.kind, name: r.g.name, inputs: r.base, framework, score: score(r.final, framework, weights, max), reasoning: r.notes.join(" ") } } },
  })));
  touch(workspaceId);
}
