import fs from "node:fs/promises";
import path from "node:path";
import express, { type Request } from "express";
import multer from "multer";
import mongoose, { type Types } from "mongoose";
import { z } from "zod";
import { root } from "./config.ts";
import { ai } from "./ai.ts";
import { HttpError, hash, matches, member, needs, objectId, onError, sign, signedIn } from "./http.ts";
import { Analytics, ChatMessage, Doc, FeatureRequest, Feedback, Import, Job, Priority, RoadmapItem, Theme, User, Workspace, type Kind } from "./models.ts";
import { FIELDS, readFile, suggest, type Mapping, type Row } from "./parse.ts";
import { enqueue, enqueueImport } from "./jobs.ts";
import { dashboard, groups, lastDate, linkUsage, measure, type Metric } from "./insights.ts";
import { formula, rescore, type Framework, type Inputs } from "./priorities.ts";
import { report, touch } from "./report.ts";
import { timeWindow } from "./window.ts";
import { summaryMarkdown, summaryPdf, toMarkdown, toPdf, type Prd, type Summary } from "./export.ts";
import { arrange, PHASES, propose, roadmap, settings } from "./roadmap.ts";
import { checkClaims, PARTS, writeSummary } from "./summary.ts";
import { usage } from "./usage.ts";

export const app = express();
app.disable("x-powered-by");
app.use((_req, res, next) => { res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" }); next(); });
app.use(express.json({ limit: "2mb" }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });
const MAX_ROWS = 20_000;

/* ---------- Accounts ---------- */
const NOBODY = await hash(crypto.randomUUID()); // compared when the email is unknown, so timing does not reveal accounts
const attempts = new Map<string, { n: number; until: number }>();
const email = z.email("Enter a valid email address.").max(200).transform((v) => v.toLowerCase());
const session = (u: { id: string; name: string; email: string }) => ({ token: sign(u.id), user: { id: u.id, name: u.name, email: u.email } });

app.get("/api/health", async (_req, res) => {
  const service = await ai<{ reports: boolean; llm: boolean; model: string | null; sentimentModel: unknown }>("/health").catch(() => null);
  res.json({ database: mongoose.connection.readyState === 1, ai: !!service, llm: service?.llm ?? false, model: service?.model ?? null, reports: service?.reports ?? false });
});
app.post("/api/auth/register", async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1, "Enter your name.").max(80), email, password: z.string().min(8, "Use at least 8 characters.").refine((p) => Buffer.byteLength(p) <= 72, "Use at most 72 characters.") }).parse(req.body);
  if (await User.exists({ email: b.email })) throw new HttpError(409, "That email already has an account. Sign in instead.");
  res.status(201).json(session(await User.create({ name: b.name, email: b.email, passwordHash: await hash(b.password) })));
});
app.post("/api/auth/login", async (req, res) => {
  const b = z.object({ email, password: z.string().max(200) }).parse(req.body);
  const key = `${req.ip} ${b.email}`, seen = attempts.get(key), now = Date.now();
  if (seen && seen.until > now && seen.n >= 8) throw new HttpError(429, "Too many attempts. Wait 10 minutes and try again.");
  const user = await User.findOne({ email: b.email });
  const ok = await matches(b.password, user?.passwordHash ?? NOBODY);
  if (!user || !ok) {
    if (attempts.size > 5000) attempts.clear();
    attempts.set(key, { n: seen && seen.until > now ? seen.n + 1 : 1, until: now + 600_000 });
    throw new HttpError(401, "The email or password is wrong.");
  }
  attempts.delete(key);
  res.json(session(user));
});

/* ---------- Workspaces ---------- */
const api = express.Router();
app.use("/api", signedIn, api);
api.get("/me", (req, res) => void res.json(req.user));
api.get("/workspaces", async (req, res) => {
  const rows = await Workspace.find({ "members.userId": req.user.id }).sort({ createdAt: 1 }).lean();
  res.json(rows.map((w) => ({ id: String(w._id), name: w.name, role: w.members.find((m) => String(m.userId) === req.user.id)?.role })));
});
const wsName = z.object({ name: z.string().trim().min(1, "Give the workspace a name.").max(80) });
api.post("/workspaces", async (req, res) => {
  const w = await Workspace.create({ name: wsName.parse(req.body).name, ownerId: req.user.id, members: [{ userId: req.user.id, role: "Admin" }] });
  res.status(201).json({ id: w.id, name: w.name, role: "Admin" });
});

const w = express.Router({ mergeParams: true });
api.use("/workspaces/:ws", member, w);
const pm = needs("PM"), admin = needs("Admin");

w.get("/", async (req, res) => {
  const users = await User.find({ _id: { $in: req.ws.members.map((m) => m.userId) } }, "name email").lean();
  res.json({ id: req.ws.id, name: req.ws.name, role: req.role, lastRelease: req.ws.lastRelease, analysis: req.ws.analysis, framework: req.ws.framework, weights: req.ws.toObject().weights,
    members: req.ws.members.map((m) => { const u = users.find((x) => String(x._id) === String(m.userId)); return { userId: String(m.userId), role: m.role, name: u?.name, email: u?.email }; }) });
});
w.patch("/", admin, async (req, res) => {
  const b = z.object({ name: wsName.shape.name.optional(), lastRelease: z.iso.date("Use a date.").nullable().optional() }).parse(req.body);
  await Workspace.updateOne({ _id: req.ws._id }, b);
  res.json({ ok: true });
});
const role = z.enum(["Admin", "PM", "Viewer"]);
w.post("/members", admin, async (req, res) => {
  const b = z.object({ email, role }).parse(req.body);
  const user = await User.findOne({ email: b.email });
  if (!user) throw new HttpError(404, "No account uses that email yet. Ask them to register first.");
  if (req.ws.members.some((m) => String(m.userId) === user.id)) throw new HttpError(409, "They are already a member.");
  await Workspace.updateOne({ _id: req.ws._id, "members.userId": { $ne: user._id } }, { $push: { members: { userId: user._id, role: b.role } } });
  res.status(201).json({ ok: true });
});
async function keepAdmin(req: Request, userId: string) {
  if (!req.ws.members.some((m) => m.role === "Admin" && String(m.userId) !== userId)) throw new HttpError(400, "A workspace needs at least one admin.");
}
w.patch("/members/:id", admin, async (req, res) => {
  const id = objectId(req.params.id), b = z.object({ role }).parse(req.body);
  if (b.role !== "Admin") await keepAdmin(req, id);
  await Workspace.updateOne({ _id: req.ws._id, "members.userId": id }, { $set: { "members.$.role": b.role } });
  res.json({ ok: true });
});
w.delete("/members/:id", admin, async (req, res) => {
  const id = objectId(req.params.id);
  await keepAdmin(req, id);
  await Workspace.updateOne({ _id: req.ws._id }, { $pull: { members: { userId: id } } });
  res.json({ ok: true });
});

/* ---------- Import ---------- */
async function rowsOf(req: Request) {
  if (!req.file) throw new HttpError(400, "Choose a file first.");
  const name = Buffer.from(req.file.originalname, "latin1").toString("utf8").slice(0, 200);
  const rows = await readFile(name, req.file.buffer);
  if (!rows.length) throw new HttpError(400, "The file has no rows.");
  if (rows.length > MAX_ROWS) throw new HttpError(400, `The file has ${rows.length} rows. Import up to ${MAX_ROWS} at a time.`);
  return { name, rows };
}
w.post("/imports/preview", pm, upload.single("file"), async (req, res) => {
  const { name, rows } = await rowsOf(req);
  res.json({ fileName: name, total: rows.length, columns: Object.keys(rows[0]), mapping: suggest(rows), sample: rows.slice(0, 5) });
});
async function startImport(workspaceId: Types.ObjectId, name: string, rows: Row[], mapping: Mapping, sourceName: string) {
  if (!mapping.text || !(mapping.text in rows[0])) throw new HttpError(400, "Choose the column that holds the feedback text.");
  const record = await Import.create({ workspaceId, fileName: name, sourceType: sourceName, rowsTotal: rows.length });
  const job = await enqueueImport(workspaceId, record.id, { rows, mapping, sourceName });
  return { importId: record.id, jobId: job.id };
}
w.post("/imports", pm, upload.single("file"), async (req, res) => {
  const { name, rows } = await rowsOf(req);
  let given: unknown;
  try { given = JSON.parse(req.body.mapping ?? "{}"); } catch { throw new HttpError(400, "The column choices could not be read."); }
  const mapping = z.object(Object.fromEntries(FIELDS.map((f) => [f, z.string().optional()]))).parse(given) as Mapping;
  res.status(202).json(await startImport(req.ws._id, name, rows, mapping, z.string().trim().max(60).parse(req.body.source ?? "") || name.replace(/\.\w+$/, "")));
});
w.get("/imports", async (req, res) => void res.json(await Import.find({ workspaceId: req.ws._id }).sort({ createdAt: -1 }).limit(30).lean()));
w.post("/demo", pm, async (req, res) => {
  const { set } = z.object({ set: z.enum(["tasklane", "phone"]) }).parse(req.body);
  if (await Feedback.exists({ workspaceId: req.ws._id })) throw new HttpError(409, "Load sample data into an empty workspace, so it doesn't mix with real feedback.");
  const read = async (f: string) => readFile(f, await fs.readFile(path.join(root, "data", f)));
  const file = set === "tasklane" ? "tasklane_feedback.csv" : "phone_reviews.csv";
  const rows = await read(file);
  if (set === "tasklane") {
    await Analytics.insertMany(toMetrics(await read("tasklane_usage.csv")).metrics.map((m) => ({ ...m, workspaceId: req.ws._id })));
    await Workspace.updateOne({ _id: req.ws._id }, { lastRelease: "2026-11-23" });
  }
  res.status(202).json(await startImport(req.ws._id, file, rows, suggest(rows), set === "tasklane" ? "Tasklane sample" : "Marketplace review"));
});
w.get("/jobs", async (req, res) => void res.json(await Job.find({ workspaceId: req.ws._id }, "type status progress error createdAt updatedAt").sort({ createdAt: -1 }).limit(5).lean()));
w.post("/analyse", pm, async (req, res) => void res.status(202).json({ jobId: (await enqueue(req.ws._id, "analysis")).id }));

function toMetrics(rows: Record<string, string>[]) {
  const metrics: Metric[] = [], rejected: string[] = [];
  rows.forEach((r, i) => {
    const get = (n: string) => Object.entries(r).find(([k]) => k.trim().toLowerCase() === n)?.[1]?.trim() ?? "";
    const raw = get("value"), value = Number(raw.replace(/[,%]/g, "")) / (raw.endsWith("%") ? 100 : 1);
    if (!get("feature") || !get("metric") || raw === "" || !Number.isFinite(value)) return void rejected.push(`Row ${i + 1} needs a feature, a metric and a number.`);
    metrics.push({ feature: get("feature").slice(0, 80), metric: get("metric").slice(0, 60), value, period: get("period").slice(0, 40) });
  });
  return { metrics, rejected };
}
w.get("/analytics", async (req, res) => void res.json(await Analytics.find({ workspaceId: req.ws._id }).sort({ feature: 1 }).lean()));
w.post("/analytics", pm, upload.single("file"), async (req, res) => {
  const { metrics, rejected } = toMetrics((await rowsOf(req)).rows);
  if (!metrics.length) throw new HttpError(400, "Nothing was imported. The CSV needs the columns feature, metric and value.");
  await Analytics.bulkWrite(metrics.map((m) => ({ updateOne: { filter: { workspaceId: req.ws._id, feature: m.feature, metric: m.metric, period: m.period }, update: { $set: { value: m.value } }, upsert: true } })));
  await rescore(req.ws._id);
  res.status(201).json({ accepted: metrics.length, rejected });
});

/* ---------- Insights ---------- */
w.get("/dashboard", async (req, res) => void res.json(await dashboard(req.ws)));
w.get("/feedback", async (req, res) => {
  const q = z.object({ q: z.string().max(100).optional(), sentiment: z.enum(["negative", "neutral", "positive"]).optional(), category: z.string().max(30).optional(), source: z.string().max(100).optional(), group: z.string().optional(), ids: z.string().max(6000).optional(), review: z.enum(["1"]).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const filter: Record<string, unknown> = { workspaceId: req.ws._id };
  if (q.sentiment) filter.sentiment = q.sentiment;
  if (q.category) filter.category = q.category;
  if (q.source) filter.source = q.source;
  if (q.review) filter.needsReview = true;
  if (q.q) { const rx = { $regex: q.q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" }; filter.$or = [{ rawText: rx }, { ref: q.q.toUpperCase() }]; }
  if (q.group) { const g = await findGroup(req, q.group); filter._id = { $in: g.doc.feedbackIds }; }
  if (q.ids) filter._id = { $in: q.ids.split(",").slice(0, 200).map(objectId) };
  const size = q.ids ? 200 : q.group ? 500 : 50;
  const [total, items] = await Promise.all([Feedback.countDocuments(filter), Feedback.find(filter, "-cleanText -fingerprint -workspaceId").sort({ date: -1, _id: 1 }).skip((q.page - 1) * size).limit(size).lean()]);
  res.json({ total, items, pages: Math.ceil(total / size) });
});
w.patch("/feedback/:id", pm, async (req, res) => {
  const b = z.object({ category: z.enum(["Bug", "Feature Request", "Complaint", "Praise", "Question"]).optional(), sentiment: z.enum(["negative", "neutral", "positive"]).optional() }).parse(req.body);
  const r = await Feedback.updateOne({ _id: objectId(req.params.id), workspaceId: req.ws._id }, { ...b, needsReview: false });
  if (!r.matchedCount) throw new HttpError(404, "Feedback not found.");
  touch(req.ws._id);
  res.json({ ok: true });
});

/** Finds feedback by meaning, using the embeddings in ChromaDB. */
w.get("/search", async (req, res) => {
  const { q } = z.object({ q: z.string().trim().min(2, "Type what to look for.").max(300) }).parse(req.query);
  const hits = await ai<{ id: string; score: number }[]>(`/search/${req.ws.id}?q=${encodeURIComponent(q)}`);
  const rows = new Map((await Feedback.find({ workspaceId: req.ws._id, _id: { $in: hits.map((h) => h.id) } }, "ref rawText sentiment category source date").lean()).map((f) => [String(f._id), f]));
  res.json(hits.flatMap((h) => { const f = rows.get(h.id); return f ? [{ ...f, score: h.score }] : []; }));
});
/** Structured report from PostgreSQL. */
w.get("/report", async (req, res) => void res.json(await report(req.ws._id)));

async function findGroup(req: Request, value: unknown) {
  const id = objectId(value), where = { _id: id, workspaceId: req.ws._id };
  const theme = await Theme.findOne(where);
  const doc = theme ?? (await FeatureRequest.findOne(where));
  if (!doc) throw new HttpError(404, "That theme no longer exists. Refresh the page.");
  return { doc, kind: (theme ? "pain_point" : "feature_request") as Kind, model: (theme ? Theme : FeatureRequest) as typeof Theme };
}
async function stats(req: Request, ids: unknown[]) {
  const [items, latest] = await Promise.all([Feedback.find({ workspaceId: req.ws._id, _id: { $in: ids } }).lean(), Feedback.findOne({ workspaceId: req.ws._id, date: { $ne: null } }, "date").sort({ date: -1 }).lean()]);
  return measure(items, latest ? lastDate([latest as never]) : null);
}
w.get("/groups", async (req, res) => { const { themes, requests } = await groups(req.ws._id); res.json({ themes, requests, analysis: req.ws.analysis }); });
w.patch("/groups/:id", pm, async (req, res) => {
  const { doc } = await findGroup(req, req.params.id);
  doc.name = z.object({ name: z.string().trim().min(1, "Give it a name.").max(90) }).parse(req.body).name;
  doc.edited = true;
  await doc.save();
  await rescore(req.ws._id);
  res.json({ ok: true });
});
w.post("/groups/merge", pm, async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string()).min(2, "Choose at least two.").max(20) }).parse(req.body);
  const found = await Promise.all([...new Set(ids)].map((i) => findGroup(req, i)));
  if (found.length < 2) throw new HttpError(400, "Choose at least two.");
  if (new Set(found.map((f) => f.kind)).size > 1) throw new HttpError(400, "Merge themes with themes, and requests with requests.");
  const [first, ...rest] = found;
  const all = [...new Map(found.flatMap((f) => f.doc.feedbackIds).map((i) => [String(i), i])).values()];
  first.doc.set({ feedbackIds: all, keywords: [...new Set(found.flatMap((f) => f.doc.keywords))].slice(0, 8), edited: true, ...(await stats(req, all)) });
  await first.doc.save();
  const gone = rest.map((r) => r.doc._id);
  await Doc.updateMany({ workspaceId: req.ws._id, featureId: { $in: gone } }, { featureId: first.doc._id });
  if (await RoadmapItem.exists({ workspaceId: req.ws._id, featureId: first.doc._id })) await RoadmapItem.deleteMany({ workspaceId: req.ws._id, featureId: { $in: gone } });
  else { // the merged group takes the earliest place one of its parts had
    const [keep, ...drop] = await RoadmapItem.find({ workspaceId: req.ws._id, featureId: { $in: gone } }).sort({ order: 1 });
    await RoadmapItem.deleteMany({ _id: { $in: drop.map((d) => d._id) } });
    if (keep) { keep.featureId = first.doc._id; await keep.save(); }
  }
  await first.model.deleteMany({ _id: { $in: gone }, workspaceId: req.ws._id });
  await rescore(req.ws._id);
  res.json({ id: first.doc.id });
});
w.post("/groups/:id/split", pm, async (req, res) => {
  const b = z.object({ name: z.string().trim().min(1, "Name the new group.").max(90), feedbackIds: z.array(z.string()).min(1, "Select the feedback to move.") }).parse(req.body);
  const { doc, model } = await findGroup(req, req.params.id);
  const move = doc.feedbackIds.filter((i) => b.feedbackIds.includes(String(i))), stay = doc.feedbackIds.filter((i) => !b.feedbackIds.includes(String(i)));
  if (!move.length || !stay.length) throw new HttpError(400, "Leave at least one item in each group.");
  const made = await model.create({ workspaceId: req.ws._id, name: b.name, summary: "", keywords: [], feedbackIds: move, exampleIds: move.slice(0, 5), edited: true, ...(await stats(req, move)) });
  doc.set({ feedbackIds: stay, exampleIds: doc.exampleIds.filter((i) => stay.some((s) => String(s) === String(i))), edited: true, ...(await stats(req, stay)) });
  await doc.save();
  await rescore(req.ws._id);
  res.status(201).json({ id: made.id });
});

/* ---------- Priorities ---------- */
const byItem = async (req: Request) => new Map([...(await Theme.find({ workspaceId: req.ws._id }).lean()), ...(await FeatureRequest.find({ workspaceId: req.ws._id }).lean())].map((g) => [String(g._id), g]));
async function ranking(req: Request) {
  const [rows, items] = await Promise.all([Priority.find({ workspaceId: req.ws._id }).sort({ score: -1, name: 1 }).lean(), byItem(req)]);
  return rows.map((p) => {
    const overrides = Object.fromEntries(Object.entries(p.overrides ?? {}).filter(([, v]) => typeof v === "number")) as Partial<Inputs>;
    const final = { ...(p.inputs as Inputs), ...overrides }, g = items.get(String(p.itemId));
    return { itemId: String(p.itemId), kind: p.kind, name: p.name, score: p.score, framework: p.framework, inputs: final, estimated: p.inputs, overridden: Object.keys(overrides), reasoning: p.reasoning, formula: formula(final, p.framework as Framework, p.score!), decision: p.decision, history: p.history, mentions: g?.mentions, uniqueCustomers: g?.uniqueCustomers, vocalCustomer: g?.vocalCustomer, feedbackIds: g?.feedbackIds.map(String) ?? [] };
  });
}
w.get("/priorities", async (req, res) => { const { framework, weights } = (await Workspace.findById(req.ws._id))!.toObject(); res.json({ framework, weights, items: await ranking(req) }); });
const weight = z.number().min(0).max(100);
w.put("/priorities/framework", pm, async (req, res) => {
  const b = z.object({ framework: z.enum(["RICE", "Impact vs Effort", "Custom"]), weights: z.object({ reach: weight, impact: weight, confidence: weight, effort: weight }).refine((x) => Object.values(x).some(Boolean), "Set at least one weight above zero.").optional() }).parse(req.body);
  await Workspace.updateOne({ _id: req.ws._id }, b);
  await rescore(req.ws._id);
  res.json({ framework: b.framework, items: await ranking(req) });
});
w.patch("/priorities/:itemId", pm, async (req, res) => {
  const n = (min: number, max: number) => z.number().min(min).max(max).nullable().optional();
  const b = z.object({ inputs: z.object({ reach: n(0, 1e7), impact: n(0.25, 3), confidence: n(10, 100), effort: n(0.25, 200) }).optional(), decision: z.enum(["Undecided", "Approved", "Rejected"]).optional(), reason: z.string().trim().max(500).default("") }).parse(req.body);
  const row = await Priority.findOne({ workspaceId: req.ws._id, itemId: objectId(req.params.itemId) });
  if (!row) throw new HttpError(404, "Not found.");
  if (b.inputs && !b.reason) throw new HttpError(400, "Say why you changed the numbers, so the team can follow the decision.");
  const changes: string[] = [];
  for (const [k, v] of Object.entries(b.inputs ?? {}) as [keyof Inputs, number | null | undefined][]) if (v !== undefined) {
    const before = row.overrides?.[k] ?? row.inputs?.[k];
    const mine = typeof row.overrides?.[k] === "number";
    if (v === before && mine) continue;
    row.set(`overrides.${k}`, v ?? undefined);
    changes.push(v === null ? `${k} back to the estimate` : v === before ? `${k} confirmed at ${v}` : `${k} from ${before} to ${v}`);
  }
  if (b.decision && b.decision !== row.decision) { changes.push(`decision to ${b.decision}`); row.decision = b.decision; }
  if (changes.length) row.history.push({ userId: new mongoose.Types.ObjectId(req.user.id), userName: req.user.name, at: new Date(), change: `Changed ${changes.join(", ")}`, reason: b.reason });
  await row.save();
  await rescore(req.ws._id);
  res.json({ items: await ranking(req) });
});

/* ---------- Documents ---------- */
const claim = z.object({ text: z.string().max(4000), citations: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(200), status: z.enum(["supported", "weak", "assumption", "unsupported"]) });
const prdShape = z.object({
  title: z.string().trim().min(1, "The document needs a title.").max(200), problem: z.array(claim).max(30), users: z.array(claim).max(30), goals: z.array(claim).max(30), metrics: z.array(claim).max(30), questions: z.array(claim).max(30),
  requirements: z.array(claim.extend({ id: z.string().max(10), priority: z.enum(["Must", "Should", "Could"]) })).max(60),
  stories: z.array(z.object({ id: z.string().max(10), title: z.string().max(200), story: z.string().max(2000), citations: claim.shape.citations, status: claim.shape.status, criteria: z.array(z.object({ given: z.string().max(1000), when: z.string().max(1000), then: z.string().max(1000) })).max(20) })).max(60),
});
const every = (p: Prd) => [...p.problem, ...p.users, ...p.goals, ...p.requirements, ...p.metrics, ...p.questions, ...p.stories];
/** Citations must point at feedback in this workspace. A claim with none is flagged, whoever wrote it. */
async function checkPrd(req: Request, prd: Prd): Promise<string[]> {
  const wanted = [...new Set(every(prd).flatMap((c) => c.citations))];
  const real = new Set((await Feedback.find({ workspaceId: req.ws._id, _id: { $in: wanted } }, "_id").lean()).map((f) => String(f._id)));
  for (const c of every(prd)) {
    c.citations = c.citations.filter((i) => real.has(i));
    if (c.citations.length) { if (c.status !== "weak") c.status = "supported"; } else if (c.status !== "assumption") c.status = "unsupported";
  }
  return [...real];
}
async function draft(req: Request, groupId: unknown, instructions: string) {
  const { doc: g, kind } = await findGroup(req, groupId);
  const priority = await Priority.findOne({ workspaceId: req.ws._id, itemId: g._id }).lean();
  if (priority?.decision === "Rejected") throw new HttpError(400, "This item was rejected. Change the decision before writing a PRD.");
  const first = new Set(g.exampleIds.map(String));
  const evidence = (await Feedback.find({ workspaceId: req.ws._id, _id: { $in: g.feedbackIds } }).lean()).sort((a, b) => Number(first.has(String(b._id))) - Number(first.has(String(a._id))));
  if (!evidence.length) throw new HttpError(400, "This item has no feedback behind it.");
  const usage = linkUsage(g as never, (await Analytics.find({ workspaceId: req.ws._id }).lean()) as unknown as Metric[], kind === "feature_request");
  const out = await ai<{ content: Prd; mode: string; llmError: string | null }>("/prd", {
    opportunity: { name: g.name, kind, mentions: g.mentions, uniqueCustomers: g.uniqueCustomers, reasoning: priority?.reasoning ?? "" }, analytics: usage ? [{ feature: usage.feature, ...usage.metrics }] : [], instructions, workspaceId: req.ws.id, decision: priority?.decision ?? "Undecided",
    evidence: evidence.map((e) => ({ id: String(e._id), ref: e.ref, text: e.rawText, sentiment: e.sentiment, category: e.category, source: e.source })),
  });
  return { ...out, citations: await checkPrd(req, out.content), kind, featureId: g._id };
}
const findDoc = async (req: Request) => { const d = await Doc.findOne({ _id: objectId(req.params.id), workspaceId: req.ws._id, type: { $ne: "Summary" } }); if (!d) throw new HttpError(404, "Document not found."); return d; };
async function sources(req: Request, ids: unknown[]) {
  const rows = await Feedback.find({ workspaceId: req.ws._id, _id: { $in: ids } }, "ref rawText source date").lean();
  return new Map(rows.map((f) => [String(f._id), { ref: f.ref, text: f.rawText, source: f.source, date: f.date }]));
}
w.get("/documents", async (req, res) => void res.json(await Doc.find({ workspaceId: req.ws._id, type: { $ne: "Summary" } }, "title status version mode kind updatedAt featureId").sort({ updatedAt: -1 }).lean()));
w.post("/documents", pm, async (req, res) => {
  const b = z.object({ itemId: z.string(), instructions: z.string().max(1000).default("") }).parse(req.body);
  const d = await draft(req, b.itemId, b.instructions);
  const note = d.mode === "gemini" ? "Drafted by Gemini" : "Drafted offline";
  const doc = await Doc.create({ workspaceId: req.ws._id, featureId: d.featureId, kind: d.kind, title: d.content.title, content: d.content, citations: d.citations, mode: d.mode, llmError: d.llmError, versions: [{ version: 1, at: new Date(), by: req.user.name, note, title: d.content.title, content: d.content }] });
  touch(req.ws._id);
  res.status(201).json({ id: doc.id });
});
w.get("/documents/:id", async (req, res) => {
  const d = await findDoc(req), all = [d.content as Prd, ...d.versions.map((v) => v.content as Prd)];
  const refs = await sources(req, [...new Set(all.flatMap((c) => every(c).flatMap((x) => x.citations)))]);
  res.json({ ...d.toObject(), refs: Object.fromEntries([...refs].map(([k, v]) => [k, v.ref])) });
});
async function saveVersion(d: Awaited<ReturnType<typeof findDoc>>, content: Prd | Summary, citations: string[], by: string, note: string, extra: object = {}) {
  const version = d.version + 1;
  d.set({ content, citations, title: content.title, version, status: "Draft", ...extra });
  d.markModified("content");
  d.versions.push({ version, at: new Date(), by, note, title: content.title, content });
  await d.save();
  touch(d.workspaceId);
  return { version };
}
w.put("/documents/:id", pm, async (req, res) => {
  const b = z.object({ content: prdShape, version: z.number() }).parse(req.body), d = await findDoc(req);
  if (b.version !== d.version) throw new HttpError(409, "Someone saved a newer version. Reload before editing.");
  res.json(await saveVersion(d, b.content, await checkPrd(req, b.content), req.user.name, "Edited"));
});
w.post("/documents/:id/regenerate", pm, async (req, res) => {
  const b = z.object({ instructions: z.string().max(1000).default("") }).parse(req.body), d = await findDoc(req);
  const n = await draft(req, String(d.featureId), b.instructions);
  res.json(await saveVersion(d, n.content, n.citations, req.user.name, n.mode === "gemini" ? "Regenerated by Gemini" : "Regenerated offline", { mode: n.mode, llmError: n.llmError }));
});
w.post("/documents/:id/restore", pm, async (req, res) => {
  const b = z.object({ version: z.number() }).parse(req.body), d = await findDoc(req), old = d.versions.find((v) => v.version === b.version);
  if (!old) throw new HttpError(404, "That version doesn't exist.");
  const content = structuredClone(old.content) as Prd;
  res.json(await saveVersion(d, content, await checkPrd(req, content), req.user.name, `Restored version ${b.version}`));
});
w.patch("/documents/:id", pm, async (req, res) => { const d = await findDoc(req); d.status = z.object({ status: z.enum(["Draft", "Approved"]) }).parse(req.body).status; await d.save(); touch(req.ws._id); res.json({ ok: true }); });
w.delete("/documents/:id", pm, async (req, res) => { await (await findDoc(req)).deleteOne(); touch(req.ws._id); res.json({ ok: true }); });
w.get("/documents/:id/export", async (req, res) => {
  const d = await findDoc(req), prd = d.content as Prd, src = await sources(req, d.citations), pdf = req.query.format === "pdf";
  const meta = `${req.ws.name}. Version ${d.version}, ${d.status.toLowerCase()}. ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`;
  const file = (prd.title.replace(/[^\w -]+/g, "").trim() || "prd").slice(0, 60);
  res.set("Content-Disposition", `attachment; filename="${file}.${pdf ? "pdf" : "md"}"`);
  if (pdf) res.type("application/pdf").send(await toPdf(prd, meta, src)); else res.type("text/markdown").send(toMarkdown(prd, meta, src));
});

/* ---------- Roadmap ---------- */
w.get("/roadmap", async (req, res) => void res.json(await roadmap(req.ws._id)));
w.post("/roadmap/propose", pm, async (req, res) => { await propose(req.ws._id); res.status(201).json(await roadmap(req.ws._id)); });
w.put("/roadmap", pm, async (req, res) => {
  const b = z.object({ items: z.array(z.object({ itemId: z.string().regex(/^[a-f\d]{24}$/i), phase: z.enum(PHASES) })).max(100) }).parse(req.body);
  await arrange(req.ws._id, b.items);
  res.json(await roadmap(req.ws._id));
});
w.patch("/roadmap/settings", pm, async (req, res) => {
  await settings(req.ws._id, z.object({ teamSize: z.number().min(0.5, "The team needs at least half a person.").max(100).optional(), startDate: z.iso.date("Use a date.").optional() }).parse(req.body));
  res.json(await roadmap(req.ws._id));
});

/* ---------- Executive summary ---------- */
const findSummary = (req: Request) => Doc.findOne({ workspaceId: req.ws._id, type: "Summary" });
const anySummary = async (req: Request) => { const d = await findSummary(req); if (!d) throw new HttpError(404, "There is no summary yet."); return d; };
const line = z.object({ text: z.string().trim().min(1, "A line is empty. Fill it in or remove it.").max(2000), citations: claim.shape.citations, status: z.enum(["supported", "weak", "assumption", "unsupported", "computed"]) }), part = z.array(line).max(20);
w.get("/summary", async (req, res) => {
  const d = await findSummary(req);
  if (!d) return void res.json(null);
  const at = d.versions.at(-1)?.at, refs = await sources(req, d.citations);
  const after = { workspaceId: req.ws._id, updatedAt: { $gt: d.generatedAt ?? new Date(0) } }, newer = (await RoadmapItem.exists(after)) || (await Priority.exists(after)) || (req.ws.analysis?.at && d.generatedAt && req.ws.analysis.at > d.generatedAt);
  res.json({ _id: d.id, title: d.title, status: d.status, version: d.version, mode: d.mode, llmError: d.llmError, content: d.content, updatedAt: at, stale: !!newer, refs: Object.fromEntries([...refs].map(([k, v]) => [k, v.ref])), versions: d.versions.map(({ version, at, by, note }) => ({ version, at, by, note })) });
});
w.post("/summary", pm, async (req, res) => {
  const n = await writeSummary(req.ws), citations = await checkClaims(req.ws._id, n.content), note = n.mode === "gemini" ? "Written by Gemini" : "Written offline", generatedAt = new Date(), old = await findSummary(req);
  if (old) return void res.json(await saveVersion(old, n.content, citations, req.user.name, note, { mode: n.mode, llmError: n.llmError, generatedAt }));
  await Doc.create({ workspaceId: req.ws._id, type: "Summary", title: n.content.title, content: n.content, citations, mode: n.mode, llmError: n.llmError, generatedAt, versions: [{ version: 1, at: generatedAt, by: req.user.name, note, title: n.content.title, content: n.content }] });
  res.status(201).json({ version: 1 });
});
w.put("/summary", pm, async (req, res) => {
  const b = z.object({ version: z.number(), content: z.object({ overview: part, problems: part, requests: part, recommendations: part, roadmap: part, risks: part }) }).parse(req.body), d = await anySummary(req);
  if (b.version !== d.version) throw new HttpError(409, "Someone saved a newer version. Reload before editing.");
  const old = d.content as Summary, before = new Map(PARTS.flatMap((p) => old[p].map((c) => [c.text, c.status] as const)));
  const content = { ...old, ...b.content };
  // A line someone rewrote is their own statement now, so it no longer counts as taken from the data.
  for (const c of Object.values(b.content).flat()) if (c.status === "computed" && before.get(c.text) !== "computed") c.status = "assumption";
  res.json(await saveVersion(d, content, await checkClaims(req.ws._id, content), req.user.name, "Edited"));
});
w.patch("/summary", pm, async (req, res) => { const d = await anySummary(req); d.status = z.object({ status: z.enum(["Draft", "Approved"]) }).parse(req.body).status; await d.save(); res.json({ ok: true }); });
w.get("/summary/export", async (req, res) => {
  const d = await anySummary(req), src = await sources(req, d.citations), pdf = req.query.format === "pdf", s = d.content as Summary;
  const meta = `Version ${d.version}, ${d.status.toLowerCase()}. ${(d.versions.at(-1)?.at ?? new Date()).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`;
  res.set("Content-Disposition", `attachment; filename="${`${req.ws.name.replace(/[^\w -]+/g, "").trim() || "Workspace"} executive summary`.slice(0, 70)}.${pdf ? "pdf" : "md"}"`);
  if (pdf) res.type("application/pdf").send(await summaryPdf(s, meta, src)); else res.type("text/markdown").send(summaryMarkdown(s, meta, src));
});

/* ---------- AI usage ---------- */
w.get("/usage", async (req, res) => void res.json(await usage(req.ws._id, z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }).parse(req.query).days)));

/* ---------- Chat ---------- */
w.get("/chat", async (req, res) => void res.json((await ChatMessage.find({ workspaceId: req.ws._id, userId: req.user.id }).sort({ createdAt: -1 }).limit(40).lean()).reverse()));
w.delete("/chat", async (req, res) => { await ChatMessage.deleteMany({ workspaceId: req.ws._id, userId: req.user.id }); res.json({ ok: true }); });
w.post("/chat", async (req, res) => {
  const { question } = z.object({ question: z.string().trim().min(2, "Type a question.").max(500) }).parse(req.body);
  const range = timeWindow(question, req.ws.lastRelease);
  let answer: { enough: boolean; segments: { text: string; citations: string[]; status: string }[]; mode: string; llmError: string | null; refs?: Record<string, string>; window?: string };
  if (range.missingRelease) answer = { enough: false, mode: "offline", llmError: null, segments: [{ text: "I don't know when the last release was. An admin can set the date in Settings.", citations: [], status: "computed" }] };
  else {
    const filter: Record<string, unknown> = { workspaceId: req.ws._id };
    if (range.from || range.to) filter.date = { ...(range.from && { $gte: range.from }), ...(range.to && { $lt: range.to }), $ne: null };
    const items = await Feedback.find(filter).sort({ date: -1 }).limit(20_000).lean(), here = new Map(items.map((i) => [String(i._id), i])), { themes, requests } = await groups(req.ws._id);
    const counted = [...themes, ...requests].map((g) => { const f = [...g.exampleIds, ...g.feedbackIds].map(String).filter((x, n, a) => here.has(x) && a.indexOf(x) === n), c = f.map((x) => here.get(x)!.customerId).filter(Boolean); return { name: g.name, kind: g.kind, count: f.length, customers: c.length >= f.length / 2 && f.length ? new Set(c).size : null, feedbackIds: f }; }).sort((a, b) => (b.customers ?? b.count) - (a.customers ?? a.count) || b.count - a.count);
    answer = await ai("/chat", { workspaceId: req.ws.id, question, window: range.label, themes: counted, priorities: (await ranking(req)).slice(0, 8), items: items.map((i) => ({ id: String(i._id), ref: i.ref, text: i.rawText, sentiment: i.sentiment, category: i.category, customerId: i.customerId, source: i.source })) });
    const cited = [...new Set(answer.segments.flatMap((s) => s.citations))].filter((i) => here.has(i));
    answer.segments.forEach((s) => (s.citations = s.citations.filter((i) => here.has(i))));
    answer.refs = Object.fromEntries(cited.map((i) => [i, here.get(i)!.ref]));
    if (range.from || range.to) answer.window = range.label;
  }
  const saved = await ChatMessage.create({ workspaceId: req.ws._id, userId: req.user.id, question, answer, citations: Object.keys(answer.refs ?? {}) });
  res.status(201).json(saved);
});

app.use("/api", () => { throw new HttpError(404, "Not found."); });
const built = path.join(root, "web", "dist");
app.use(express.static(built));
app.get(/^\/(?!api\/).*/, (_req, res, next) => res.sendFile(path.join(built, "index.html"), (err) => err && next(new HttpError(404, "The web app isn't built. Run npm run build, or use npm run dev."))));
app.use(onError);
