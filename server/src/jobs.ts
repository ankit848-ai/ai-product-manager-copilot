/** Import and analysis run here, outside the request. Jobs live in MongoDB, so a restart picks them up again. */
import type { Types } from "mongoose";
import { Doc, FeatureRequest, Feedback, Import, Job, Priority, RoadmapItem, Theme, Workspace, type Kind } from "./models.ts";
import { ai } from "./ai.ts";
import { HttpError } from "./http.ts";
import { toDate, toRating, type Mapping, type Row } from "./parse.ts";
import { lastDate, measure } from "./insights.ts";
import { rescore } from "./priorities.ts";

type Processed = { rawText: string; cleanText: string; piiMasked: number; language: string; reject: string | null; fingerprint: string; signature: string[]; sentiment: string; sentimentScore: number; needsReview: boolean; category: string };
type Group = { name: string; summary: string; keywords: string[]; kind: Kind; feedbackIds: string[]; exampleIds: string[]; severity: { level: string; share: number; note: string } };

const BATCH = 500;
let busy = false;
/** Uploaded rows are unmasked, so they stay in memory and are never written to the database. */
const uploads = new Map<string, Upload>();
export type Upload = { rows: Row[]; mapping: Mapping; sourceName: string };

export async function enqueueImport(workspaceId: Types.ObjectId, importId: string, upload: Upload) {
  uploads.set(importId, upload);
  return enqueue(workspaceId, "import", { importId });
}

export async function enqueue(workspaceId: Types.ObjectId, type: "import" | "analysis", payload: unknown = {}) {
  if (type === "analysis") {
    const waiting = await Job.findOne({ workspaceId, type, status: "queued" });
    if (waiting) return waiting;
  }
  const job = await Job.create({ workspaceId, type, payload });
  void drain();
  return job;
}

export async function resume() {
  await Job.updateMany({ status: "running" }, { status: "queued" });
  void drain();
}

async function drain() {
  if (busy) return;
  busy = true;
  try {
    for (;;) {
      const job = await Job.findOneAndUpdate({ status: "queued" }, { status: "running", $inc: { attempts: 1 } }, { sort: { createdAt: 1 }, returnDocument: "after" });
      if (!job) break;
      const say = (progress: string) => Job.updateOne({ _id: job._id }, { progress }).exec();
      try {
        if (job.type === "import") await runImport(job.workspaceId, job.payload, say);
        else await runAnalysis(job.workspaceId, say);
        await Job.updateOne({ _id: job._id }, { status: "completed", progress: "Done", payload: null });
      } catch (err) {
        const message = err instanceof HttpError ? err.message : "The job failed. The details are in the server log.";
        if (!(err instanceof HttpError)) console.error(err);
        const retry = err instanceof HttpError && err.status === 503 && job.attempts < 3;
        await Job.updateOne({ _id: job._id }, { status: retry ? "queued" : "failed", error: message, progress: retry ? "Trying again" : "Failed" });
        if (job.type === "import") await Import.updateOne({ _id: job.payload.importId }, { status: retry ? "queued" : "failed", error: message });
      }
    }
  } catch (err) {
    console.error("Job runner stopped", err);
  } finally { busy = false; }
}

const overlap = (a: string[], b: string[]) => {
  const set = new Set(a);
  const same = b.filter((w) => set.has(w)).length;
  return same / (a.length + b.length - same);
};

export async function runImport(workspaceId: Types.ObjectId, payload: { importId: string }, say: (s: string) => unknown) {
  const { importId } = payload;
  const upload = uploads.get(importId);
  if (!upload) throw new HttpError(410, "The server restarted during this import. Upload the file again.");
  const { rows, mapping, sourceName } = upload;
  await Import.updateOne({ _id: importId }, { status: "running" });
  await Feedback.deleteMany({ workspaceId, importId }); // a retried import starts clean, so results are never doubled
  const col = (r: Row, f: keyof Mapping) => (mapping[f] ? r[mapping[f]]?.trim() || undefined : undefined);
  const rejections: { row: number; reason: string; text: string }[] = [];
  const known = new Map<string, Set<string>>(); // fingerprint -> customers who already sent it
  for (const f of await Feedback.find({ workspaceId }, "fingerprint customerId").lean()) known.set(f.fingerprint!, (known.get(f.fingerprint!) ?? new Set()).add(f.customerId ?? ""));
  const mine = new Map<string, string[][]>(); // customer -> word sets, for near-duplicates
  let accepted = 0, duplicates = 0, masked = 0;

  for (let start = 0; start < rows.length; start += BATCH) {
    const part = rows.slice(start, start + BATCH);
    const done = await ai<Processed[]>("/process", { workspaceId: String(workspaceId), items: part.map((r) => ({ text: (col(r, "text") ?? "").slice(0, 20_000), rating: toRating(col(r, "rating")), customerId: col(r, "customerId"), type: col(r, "type") })) });
    const keep: Record<string, unknown>[] = [];
    done.forEach((p, i) => {
      const row = part[i], customer = col(row, "customerId") ?? null, line = start + i + 1;
      const reject = (reason: string) => rejections.push({ row: line, reason, text: p.rawText.slice(0, 120) });
      if (p.reject) { if (p.reject === "Duplicate") duplicates++; return void reject(p.reject); }
      // The same words from different customers are separate evidence. Without IDs, only long identical texts count as copies.
      const senders = known.get(p.fingerprint);
      if (senders && (customer ? senders.has(customer) : p.signature.length >= 8)) { duplicates++; return void reject("Duplicate"); }
      if (customer) {
        const earlier = mine.get(customer) ?? [];
        if (p.signature.length >= 5 && earlier.some((e) => overlap(e, p.signature) >= 0.85)) { duplicates++; return void reject("Near-duplicate from the same customer"); }
        mine.set(customer, [...earlier, p.signature]);
      }
      known.set(p.fingerprint, (senders ?? new Set()).add(customer ?? ""));
      masked += p.piiMasked;
      const { reject: _r, signature: _s, ...fields } = p;
      keep.push({ workspaceId, importId, ...fields, source: col(row, "source") ?? sourceName, customerId: customer, rating: toRating(col(row, "rating")), date: toDate(col(row, "date")) });
    });
    if (keep.length) {
      const ws = await Workspace.findByIdAndUpdate(workspaceId, { $inc: { nextRef: keep.length } }); // returns the value before the change
      keep.forEach((k, i) => (k.ref = `F-${ws!.nextRef + i}`));
      await Feedback.insertMany(keep);
    }
    accepted += keep.length;
    await say(`Cleaned ${Math.min(start + BATCH, rows.length)} of ${rows.length} rows`);
  }
  await Import.updateOne({ _id: importId }, { status: "completed", error: null, rowsAccepted: accepted, rowsRejected: rejections.length, duplicates, piiMasked: masked, rejections: rejections.slice(0, 200) });
  uploads.delete(importId);
  if (accepted) await enqueue(workspaceId, "analysis");
}

export async function runAnalysis(workspaceId: Types.ObjectId, say: (s: string) => unknown) {
  const items = await Feedback.find({ workspaceId }).lean();
  const edited = [...(await Theme.find({ workspaceId, edited: true }, "feedbackIds").lean()), ...(await FeatureRequest.find({ workspaceId, edited: true }, "feedbackIds").lean())];
  // Embedding is the slow step, so it is sent in parts. Feedback embedded earlier is skipped by the service.
  for (let n = 0; n < items.length; n += BATCH) {
    await say(`Reading ${Math.min(n + BATCH, items.length)} of ${items.length} feedback items`);
    const { ok } = await ai<{ ok: boolean }>("/index", { workspaceId: String(workspaceId), total: items.length, items: items.slice(n, n + BATCH).map((f) => ({ id: String(f._id), ref: f.ref, text: f.rawText, sentiment: f.sentiment })) });
    if (!ok) break; // the analysis then uses TF-IDF
  }
  await say(`Grouping ${items.length} feedback items`);
  const result = items.length
    ? await ai<{ groups: Group[]; ungrouped: string[]; method: string; llmError: string | null; embeddingModel: string | null; severity: Record<string, Group["severity"]> }>("/analyse", { workspaceId: String(workspaceId), locked: edited.map((o) => ({ id: String(o._id), feedbackIds: o.feedbackIds.map(String) })), items: items.map((f) => ({ id: String(f._id), ref: f.ref, text: f.rawText, sentiment: f.sentiment, category: f.category })) })
    : { groups: [], ungrouped: [], method: "", llmError: null, embeddingModel: null, severity: {} };
  const byId = new Map(items.map((f) => [String(f._id), f]));
  const until = lastDate(items);

  for (const [M, kind] of [[Theme, "pain_point"], [FeatureRequest as typeof Theme, "feature_request"]] as const) {
    const old = await M.find({ workspaceId });
    const locked = old.filter((o) => o.edited); // groups the PM renamed, merged or split survive a new analysis
    const keepIds = new Set(locked.map((o) => String(o._id)));
    const inLocked = new Set(locked.flatMap((o) => o.feedbackIds.map(String)));
    for (const o of locked) { await M.updateOne({ _id: o._id }, { ...measure(o.feedbackIds.map((i) => byId.get(String(i))!).filter(Boolean), until), severity: result.severity[String(o._id)] }); }
    for (const g of result.groups.filter((g) => g.kind === kind)) {
      const ids = g.feedbackIds.filter((i) => !inLocked.has(i));
      if (ids.length < 2) continue;
      const fields = { workspaceId, name: g.name, summary: g.summary, keywords: g.keywords, feedbackIds: ids, exampleIds: g.exampleIds.filter((i) => ids.includes(i)), severity: g.severity, ...measure(ids.map((i) => byId.get(i)!), until) };
      // Reuse the group that shares most feedback, so its PM decisions and documents stay attached.
      const same = old.filter((o) => !keepIds.has(String(o._id))).map((o) => ({ o, n: o.feedbackIds.filter((i) => ids.includes(String(i))).length / Math.max(ids.length, o.feedbackIds.length) })).sort((a, b) => b.n - a.n)[0];
      if (same && same.n >= 0.5) { await M.updateOne({ _id: same.o._id }, fields); keepIds.add(String(same.o._id)); }
      else keepIds.add(String((await M.create(fields))._id));
    }
    const documented = new Set((await Doc.find({ workspaceId, type: { $ne: "Summary" } }, "featureId").lean()).map((d) => String(d.featureId)));
    const gone = old.filter((o) => !keepIds.has(String(o._id)) && !documented.has(String(o._id))).map((o) => o._id);
    await M.deleteMany({ _id: { $in: gone } });
    await Priority.deleteMany({ workspaceId, itemId: { $in: gone } });
    await RoadmapItem.deleteMany({ workspaceId, featureId: { $in: gone } });
  }
  await Feedback.updateMany({ workspaceId }, result.embeddingModel ? { embedding: { store: "chroma", model: result.embeddingModel } } : { $unset: { embedding: 1 } });
  await say("Ranking opportunities");
  await Workspace.updateOne({ _id: workspaceId }, { analysis: { at: new Date(), method: result.method, embeddingModel: result.embeddingModel, llmError: result.llmError, ungrouped: result.ungrouped.length } });
  await rescore(workspaceId);
}

