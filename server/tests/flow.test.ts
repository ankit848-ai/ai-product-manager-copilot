/** Runs the real API, MongoDB and Python service together, from upload to PRD and chat. */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { MongoMemoryServer } from "mongodb-memory-server";

process.env.GEMINI_API_KEY = "";
process.env.JWT_SECRET = "test";
process.env.AI_SERVICE_URL = "http://127.0.0.1:8099";
process.env.CHROMA_PATH = fs.mkdtempSync(path.join(os.tmpdir(), "prism-"));
const { default: mongoose } = await import("mongoose");
const { app } = await import("../src/app.ts");
const { AiEvent, Feedback, Job } = await import("../src/models.ts");

let mongo: MongoMemoryServer, python: ChildProcess, base = "", server: ReturnType<typeof app.listen>;
const call = async (method: string, url: string, token = "", body?: unknown) => {
  const form = body instanceof FormData;
  const res = await fetch(base + url, { method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(!form && body ? { "content-type": "application/json" } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  const type = res.headers.get("content-type") ?? "";
  return { status: res.status, body: type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()) } as { status: number; body: any };
};
const settle = async (url: string, token: string) => {
  for (let n = 0; n < 300; n++) { const { body } = await call("GET", `${url}/jobs`, token); if (body.length > 1 && body.every((j: any) => ["completed", "failed"].includes(j.status))) return body; await new Promise((r) => setTimeout(r, 200)); }
  throw new Error("Jobs did not finish");
};
let pm = "", other = "", ws = "";

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  python = spawn("uv", ["run", "uvicorn", "backend.main:app", "--port", "8099"], { cwd: path.resolve(import.meta.dirname, "../.."), stdio: "ignore", detached: process.platform !== "win32" });
  for (let n = 0; n < 200; n++) { try { if ((await fetch("http://127.0.0.1:8099/health", { headers: { "x-service-token": "local-dev-token" } })).ok) break; } catch { /* still starting */ } await new Promise((r) => setTimeout(r, 300)); }
  server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  pm = (await call("POST", "/auth/register", "", { name: "Asha", email: "Asha@example.com", password: "correct horse" })).body.token;
  other = (await call("POST", "/auth/register", "", { name: "Ben", email: "ben@example.com", password: "correct horse" })).body.token;
  ws = `/workspaces/${(await call("POST", "/workspaces", pm, { name: "Tasklane" })).body.id}`;
});
after(async () => { server?.close(); await mongoose.disconnect(); await mongo?.stop(); if (python?.pid) { try { process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(python.pid), "/T", "/F"]) : process.kill(-python.pid); } catch { /* gone */ } } });

test("accounts, roles and workspace isolation", async () => {
  assert.equal((await call("GET", "/workspaces")).status, 401);
  assert.equal((await call("POST", "/auth/login", "", { email: "asha@example.com", password: "nope" })).status, 401);
  assert.equal((await call("GET", `${ws}/dashboard`, other)).status, 404);
  await call("POST", `${ws}/members`, pm, { email: "ben@example.com", role: "Viewer" });
  assert.equal((await call("GET", `${ws}/dashboard`, other)).status, 200);
  assert.equal((await call("POST", `${ws}/demo`, other, { set: "tasklane" })).status, 403);
});

test("import cleans, masks and explains every rejected row", async () => {
  await call("POST", `${ws}/demo`, pm, { set: "tasklane" });
  assert.ok((await settle(ws, pm)).every((j: any) => j.status === "completed"));
  const [imp] = (await call("GET", `${ws}/imports`, pm)).body;
  assert.equal(imp.rowsAccepted + imp.rowsRejected, imp.rowsTotal);
  assert.equal(imp.duplicates, 1);
  assert.ok(imp.rejections.length >= 6 && imp.rejections.every((r: any) => r.reason));
  const stored = JSON.stringify([await Feedback.find().lean(), await Job.find().lean()]);
  for (const secret of ["98765", "meera.k@example.com", "Arjun", "4111"]) assert.ok(!stored.includes(secret), `${secret} was stored`);
});

test("feedback is embedded, searchable by meaning, and Word files import", async () => {
  assert.equal((await Feedback.findOne().lean())?.embedding?.store, "chroma");
  const hits = (await call("GET", `${ws}/search?q=${encodeURIComponent("my edits vanish between devices")}`, pm)).body;
  assert.match(hits[0].rawText, /sync|lost|disappear/i);
  assert.equal((await call("GET", `${ws}/search?q=sync`, "")).status, 401);
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(path.resolve(import.meta.dirname, "../../data/interview_notes.docx"))]), "notes.docx");
  const seen = (await call("POST", `${ws}/imports/preview`, pm, form)).body;
  assert.ok(seen.total >= 5 && seen.mapping.text === "text" && !JSON.stringify(seen.sample).includes("Priya:"), JSON.stringify(seen));
});

test("the report reads PostgreSQL, or says it is unavailable", async () => {
  const r = await call("GET", `${ws}/report`, pm);
  if (r.status === 503) return assert.match(r.body.error, /PostgreSQL/);
  const d = (await call("GET", `${ws}/dashboard`, pm)).body;
  assert.equal(r.body.total, d.total);
  assert.ok(Array.isArray(r.body.roadmap)); assert.ok(r.body.themes.length && r.body.priorities.length && r.body.cube.reduce((n: number, c: any) => n + c.items, 0) === d.total);
});

test("themes link to evidence and one loud customer is flagged", async () => {
  const { themes, requests } = (await call("GET", `${ws}/groups`, pm)).body;
  assert.ok(themes.length >= 4 && requests.length >= 2);
  const f = (await call("GET", `${ws}/feedback?group=${themes[0]._id}`, pm)).body;
  assert.equal(f.total, themes[0].mentions);
  const dark = requests.find((r: any) => /dark/i.test(r.name));
  assert.equal(dark.vocalCustomer, true);
  assert.equal(dark.usage.signal, "conflict");
});

test("ranking follows the framework, keeps overrides and logs why", async () => {
  const first = (await call("GET", `${ws}/priorities`, pm)).body.items;
  const target = first.at(-1);
  assert.equal((await call("PATCH", `${ws}/priorities/${target.itemId}`, pm, { inputs: { effort: 0.25 } })).status, 400);
  const changed = (await call("PATCH", `${ws}/priorities/${target.itemId}`, pm, { inputs: { reach: 5000 }, reason: "Enterprise deal" })).body.items;
  assert.equal(changed[0].itemId, target.itemId);
  assert.match(changed[0].history[0].reason, /Enterprise/);
  await call("PUT", `${ws}/priorities/framework`, pm, { framework: "Custom", weights: { reach: 0, impact: 100, confidence: 0, effort: 0 } });
  const back = (await call("PUT", `${ws}/priorities/framework`, pm, { framework: "RICE" })).body.items;
  assert.equal(back[0].inputs.reach, 5000);
  await call("PATCH", `${ws}/priorities/${target.itemId}`, pm, { inputs: { reach: null }, reason: "Deal closed" });
});

test("merge and split keep every feedback item, and survive a new analysis", async () => {
  const { themes } = (await call("GET", `${ws}/groups`, pm)).body, [a, b] = themes.slice(-2);
  const all = new Set([...a.feedbackIds, ...b.feedbackIds]);
  const { id } = (await call("POST", `${ws}/groups/merge`, pm, { ids: [a._id, b._id] })).body;
  assert.equal((await call("GET", `${ws}/feedback?group=${id}`, pm)).body.total, all.size);
  const split = (await call("POST", `${ws}/groups/${id}/split`, pm, { name: "Split out", feedbackIds: [a.feedbackIds[0]] })).body;
  await call("POST", `${ws}/analyse`, pm); await settle(ws, pm);
  assert.ok((await call("GET", `${ws}/groups`, pm)).body.themes.some((t: any) => t._id === split.id && t.name === "Split out"));
});

test("a PRD cites real feedback, flags unsupported claims, versions and exports", async () => {
  const items = (await call("GET", `${ws}/priorities`, pm)).body.items, item = items[0], last = items.at(-1);
  await call("PATCH", `${ws}/priorities/${last.itemId}`, pm, { decision: "Rejected" });
  assert.equal((await call("POST", `${ws}/documents`, pm, { itemId: last.itemId })).status, 400);
  const { id } = (await call("POST", `${ws}/documents`, pm, { itemId: item.itemId })).body;
  const doc = (await call("GET", `${ws}/documents/${id}`, pm)).body;
  assert.ok(doc.content.requirements.length && doc.content.stories.every((s: any) => s.criteria.length));
  assert.ok(doc.content.requirements.every((r: any) => r.citations.length && r.citations.every((c: string) => doc.refs[c])));
  const content = structuredClone(doc.content);
  content.requirements[0].citations = ["a".repeat(24)];
  content.goals[0].text = "Edited goal";
  assert.equal((await call("PUT", `${ws}/documents/${id}`, pm, { content, version: 1 })).body.version, 2);
  assert.equal((await call("PUT", `${ws}/documents/${id}`, pm, { content, version: 1 })).status, 409);
  const saved = (await call("GET", `${ws}/documents/${id}`, pm)).body;
  assert.equal(saved.content.requirements[0].status, "unsupported");
  assert.equal(saved.versions.length, 2);
  assert.match((await call("GET", `${ws}/documents/${id}/export?format=md`, pm)).body.toString(), /Edited goal[\s\S]*User stories/);
  assert.equal((await call("GET", `${ws}/documents/${id}/export?format=pdf`, pm)).body.subarray(0, 4).toString(), "%PDF");
});

test("the roadmap is proposed, moved, dated and kept inside the workspace", async () => {
  const items = (await call("GET", `${ws}/priorities`, pm)).body.items, open = items.filter((i: any) => i.decision !== "Rejected"), no = items.find((i: any) => i.decision === "Rejected");
  await call("PATCH", `${ws}/priorities/${open.at(-1).itemId}`, pm, { decision: "Approved" });
  await call("PATCH", `${ws}/roadmap/settings`, pm, { teamSize: 3, startDate: "2027-01-04" });
  const plan = (await call("POST", `${ws}/roadmap/propose`, pm)).body;
  assert.equal(plan.items[0].itemId, open.at(-1).itemId, "approved items come first");
  assert.equal(plan.items[0].start.slice(0, 10), "2027-01-04"); assert.equal(plan.items[0].end.slice(0, 10), "2027-01-10");
  assert.equal(plan.items[1].start.slice(0, 10), "2027-01-11");
  assert.ok(plan.items.every((i: any) => i.itemId !== no.itemId && i.reason) && plan.warnings.some((x: string) => /placeholder/.test(x)));
  assert.ok(!plan.warnings.some((x: string) => /holds/.test(x)), "the proposal fits its own periods");
  await call("PATCH", `${ws}/priorities/${plan.items[0].itemId}`, pm, { inputs: { effort: plan.items[0].effort }, reason: "Set on the roadmap" });
  assert.equal((await call("GET", `${ws}/roadmap`, pm)).body.items[0].effortSet, true, "a guess can be confirmed");
  const order = plan.items.map((i: any) => ({ itemId: i.itemId, phase: i.phase })), last = order.pop();
  const moved = (await call("PUT", `${ws}/roadmap`, pm, { items: [{ ...last, phase: "Now" }, ...order] })).body;
  assert.equal(moved.items[0].itemId, last.itemId); assert.equal(moved.items[0].start.slice(0, 10), "2027-01-04");
  if (last.phase !== "Now") assert.match(moved.items[0].reason, /You moved this from/);
  const less = (await call("PUT", `${ws}/roadmap`, pm, { items: order })).body;
  assert.ok(less.missing.some((m: any) => m.itemId === last.itemId) && less.items.length === order.length);
  assert.equal((await call("PUT", `${ws}/roadmap`, pm, { items: [{ itemId: no.itemId, phase: "Now" }] })).status, 400);
  assert.equal((await call("PUT", `${ws}/roadmap`, pm, { items: [order[0], order[0]] })).status, 400);
  assert.equal((await call("PUT", `${ws}/roadmap`, other, { items: [] })).status, 403, "viewers can't move items");
  assert.equal((await call("GET", `${ws}/roadmap`, other)).status, 200);
  const third = (await call("POST", "/auth/register", "", { name: "Cy", email: "cy@example.com", password: "correct horse" })).body.token;
  for (const path of ["roadmap", "summary", "usage", "summary/export"]) assert.equal((await call("GET", `${ws}/${path}`, third)).status, 404, path);
});

test("the executive summary cites real feedback, keeps versions and exports", async () => {
  assert.equal((await call("GET", `${ws}/summary`, pm)).body, null);
  assert.equal((await call("GET", `${ws}/summary/export`, pm)).status, 404);
  assert.equal((await call("POST", `${ws}/summary`, other)).status, 403);
  assert.equal((await call("POST", `${ws}/summary`, pm)).status, 201);
  const s = (await call("GET", `${ws}/summary`, pm)).body, d = (await call("GET", `${ws}/dashboard`, pm)).body;
  assert.equal(s.content.figures.total, d.total); assert.match(s.content.overview[0].text, new RegExp(`${d.total} comments`));
  assert.ok(s.content.problems.length >= 3 && s.content.problems.every((c: any) => c.citations.length && c.citations.every((i: string) => s.refs[i])));
  assert.ok(s.content.roadmap.length && s.content.plan.length && s.content.recommendations.length && s.content.risks.length);
  assert.equal(s.stale, false);
  await call("PATCH", `${ws}/roadmap/settings`, pm, { teamSize: 4 });
  assert.equal((await call("GET", `${ws}/summary`, pm)).body.stale, true, "a changed plan is noticed");
  const { figures: _f, plan: _p, title: _t, ...content } = structuredClone(s.content);
  content.overview[0].text = "Everyone is happy."; content.problems[0].citations = ["b".repeat(24)];
  assert.equal((await call("PUT", `${ws}/summary`, pm, { version: 1, content })).body.version, 2);
  assert.equal((await call("PUT", `${ws}/summary`, pm, { version: 1, content })).status, 409);
  const edited = (await call("GET", `${ws}/summary`, pm)).body;
  assert.equal(edited.content.overview[0].status, "assumption"); assert.equal(edited.content.problems[0].status, "unsupported"); assert.ok(edited.content.figures.total);
  assert.equal((await call("GET", `${ws}/summary/export?format=pdf`, other)).body.subarray(0, 4).toString(), "%PDF");
  assert.match((await call("GET", `${ws}/summary/export?format=md`, pm)).body.toString(), /Everyone is happy[\s\S]*Roadmap dates/);
  assert.ok((await call("GET", `${ws}/documents`, pm)).body.every((x: any) => !/executive summary/.test(x.title)), "the summary is not listed as a PRD");
});

test("chat answers with citations, respects dates and admits missing data", async () => {
  const ask = async (question: string) => (await call("POST", `${ws}/chat`, pm, { question })).body.answer;
  const top = await ask("What are users complaining about most since the last release?");
  assert.match(top.window, /23 Nov 2026/);
  assert.ok(top.enough && Object.keys(top.refs).length);
  assert.match((await ask("How many people mention calendar?")).segments[0].text, /\d+ of \d+/);
  assert.equal((await ask("What do customers say about cryptocurrency wallets?")).enough, false);
});

test("AI usage is recorded by task without storing any text", async () => {
  await new Promise((r) => setTimeout(r, 300));
  const u = (await call("GET", `${ws}/usage?days=7`, pm)).body, tasks = new Set(u.steps.map((s: any) => s.task));
  for (const t of ["Cleaning", "Embedding", "Finding problems", "Writing PRDs", "Answering questions", "Planning the roadmap", "Executive summary"]) assert.ok(tasks.has(t) || (t === "Embedding" && u.models.length), t);
  assert.equal(u.total.calls, 0); assert.ok(u.models.some((m: any) => m.kind === "embedding" && m.calls > 0));
  assert.ok(!JSON.stringify(await AiEvent.find().lean()).toLowerCase().includes("checklist"));
  assert.equal((await call("GET", `${ws}/usage?days=500`, pm)).status, 400);
});
