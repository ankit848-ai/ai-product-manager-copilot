/** Token tracking and observability: what each AI step did, how long it took, what it used and what failed. */
import { randomUUID } from "node:crypto";
import type { Types } from "mongoose";
import { AiEvent } from "./models.ts";

export type Trace = { kind: "model" | "embedding" | "step"; step: string; model: string; ok: boolean; error?: string; ms: number; inputTokens?: number; outputTokens?: number; items?: number };
const TASKS: Record<string, string> = { "/process": "Cleaning", "/index": "Embedding", "/analyse": "Finding problems", "/prd": "Writing PRDs", "/chat": "Answering questions", "/roadmap": "Planning the roadmap", "/summary": "Executive summary" };

/** Saving a trace never slows down or breaks the work it describes. */
export function saveTrace(path: string, workspaceId: string | undefined, header: string | null) {
  const task = TASKS[path];
  if (!task || !workspaceId || !header) return;
  try {
    const run = randomUUID();
    void AiEvent.insertMany((JSON.parse(header) as Trace[]).map((e) => ({ ...e, workspaceId, task, run }))).catch((err) => console.warn("AI usage was not saved:", (err as Error).message));
  } catch { /* an unreadable header is ignored */ }
}

export async function usage(workspaceId: Types.ObjectId, days: number) {
  const where = { workspaceId, createdAt: { $gte: new Date(Date.now() - days * 864e5) } };
  const sums = { calls: { $sum: 1 }, failed: { $sum: { $cond: ["$ok", 0, 1] } }, inputTokens: { $sum: "$inputTokens" }, outputTokens: { $sum: "$outputTokens" }, ms: { $avg: "$ms" } };
  const by = (match: object, _id: unknown) => AiEvent.aggregate<{ _id: any; calls: number; failed: number; inputTokens: number; outputTokens: number; ms: number }>([{ $match: { ...where, ...match } }, { $group: { _id, ...sums } }, { $sort: { inputTokens: -1, calls: -1 } }]);
  const model = { kind: "model" };
  const [total, tasks, models, daily, steps, recent] = await Promise.all([by(model, null), by(model, "$task"), by({ kind: { $in: ["model", "embedding"] } }, { model: "$model", kind: "$kind" }),
    by(model, { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "Asia/Kolkata" } }), by({ kind: "step" }, { task: "$task", step: "$step" }), AiEvent.find({ ...where, kind: "model" as const }).sort({ createdAt: -1 }).limit(25).lean()]);
  const row = ({ _id, ...r }: (typeof tasks)[number]) => ({ ...r, ms: Math.round(r.ms) });
  return {
    days, total: total[0] ? row(total[0]) : { calls: 0, failed: 0, inputTokens: 0, outputTokens: 0, ms: 0 },
    tasks: tasks.map((t) => ({ name: t._id as string, ...row(t) })), models: models.map((t) => ({ name: t._id.model as string, kind: t._id.kind as string, ...row(t) })),
    daily: daily.map((t) => ({ day: t._id as string, tokens: t.inputTokens + t.outputTokens })).sort((a, b) => a.day.localeCompare(b.day)),
    steps: steps.map((t) => ({ task: t._id.task as string, step: t._id.step as string, ...row(t) })).sort((a, b) => b.ms - a.ms),
    recent: recent.map((e) => ({ at: e.createdAt, task: e.task, model: e.model, ok: e.ok, error: e.error, ms: e.ms, inputTokens: e.inputTokens, outputTokens: e.outputTokens })),
  };
}
