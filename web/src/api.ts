export type Sentiment = "negative" | "neutral" | "positive";
export type Role = "Admin" | "PM" | "Viewer";
export type Kind = "pain_point" | "feature_request";
export type User = { id: string; name: string; email: string };
export type Usage = { feature: string; signal: "agrees" | "conflict" | "neutral"; note: string } | null;
export type Workspace = { id: string; name: string; role: Role; lastRelease: string | null; analysis?: Analysis; members: { userId: string; role: Role; name?: string; email?: string }[] };
export type Analysis = { at?: string; method?: string; llmError?: string | null; ungrouped?: number };
export type Feedback = { _id: string; ref: string; rawText: string; source?: string; customerId: string | null; rating: number | null; date: string | null; language: string; category: string; sentiment: Sentiment; needsReview: boolean; piiMasked: number };
export type Group = { _id: string; kind: Kind; name: string; summary?: string; keywords: string[]; feedbackIds: string[]; exampleIds: string[]; mentions: number; uniqueCustomers: number | null; topCustomerShare: number | null; vocalCustomer: boolean; sentiment: Record<Sentiment, number>; trend: { recent: number; previous: number; direction: string }; edited: boolean; usage: Usage; quote?: { id: string; ref: string; text: string } | null };
export type Star = { id: string; ref: string; mood: Sentiment; text: string };
export type SkyGroup = { _id: string; name: string; kind: Kind; mentions: number; uniqueCustomers: number | null; stars: Star[] };
export type Dashboard = { total: number; customers: number | null; undated: number; needsReview: number; sentiment: Record<Sentiment, number>; categories: Count[]; sources: Count[]; weeks: ({ week: string } & Record<Sentiment, number>)[]; themes: Group[]; requests: Group[]; quiet: { feature: string; dropOff: number }[] };
export type Count = { name: string; count: number };
export type Inputs = { reach: number; impact: number; confidence: number; effort: number };
export type Priority = { itemId: string; kind: Kind; name: string; score: number; inputs: Inputs; estimated: Inputs; overridden: (keyof Inputs)[]; reasoning: string; formula: string; decision: "Undecided" | "Approved" | "Rejected"; history: { userName: string; at: string; change: string; reason: string }[]; mentions: number; uniqueCustomers: number | null; vocalCustomer: boolean; feedbackIds: string[] };
export type Framework = "RICE" | "Impact vs Effort" | "Custom";
export type Status = "supported" | "weak" | "assumption" | "unsupported" | "computed";
export type Claim = { text: string; citations: string[]; status: Status };
export type Requirement = Claim & { id: string; priority: "Must" | "Should" | "Could" };
export type Story = { id: string; title: string; story: string; citations: string[]; status: Status; criteria: { given: string; when: string; then: string }[] };
export type Prd = { title: string; problem: Claim[]; users: Claim[]; goals: Claim[]; requirements: Requirement[]; metrics: Claim[]; questions: Claim[]; stories: Story[] };
export type DocRow = { _id: string; title: string; status: "Draft" | "Approved"; version: number; mode: string; kind: Kind; updatedAt: string; featureId: string };
export type Doc = DocRow & { content: Prd; llmError?: string | null; refs: Record<string, string>; versions: { version: number; at: string; by: string; note: string }[] };
export type ImportRow = { _id: string; fileName: string; status: string; rowsTotal: number; rowsAccepted: number; rowsRejected: number; duplicates: number; piiMasked: number; rejections: { row: number; reason: string; text: string }[]; error?: string; createdAt: string };
export type Job = { _id: string; type: "import" | "analysis"; status: string; progress: string; error?: string };
export type Answer = { enough: boolean; segments: Claim[]; mode: string; llmError?: string | null; refs?: Record<string, string>; window?: string };
export type Chat = { _id: string; question: string; answer: Answer; createdAt: string };
export type Phase = "Now" | "Next" | "Later";
export type RoadmapItem = { itemId: string; name: string; kind: Kind; score: number; decision: Priority["decision"]; effort: number; effortSet: boolean; phase: Phase; reason: string; moved: boolean; weeks: number; start: string; end: string; prd: { id: string; status: string } | null };
export type Roadmap = { teamSize: number; startDate: string; items: RoadmapItem[]; load: Record<Phase, number>; warnings: string[]; missing: { itemId: string; name: string; score: number; decision: Priority["decision"] }[] };
export type SummaryContent = Record<"overview" | "problems" | "requests" | "recommendations" | "roadmap" | "risks", Claim[]> & { title: string; figures: { total: number; customers: number | null } & Record<Sentiment, number>; plan: { name: string; phase: Phase; start: string; end: string; decision: string }[] };
export type SummaryDoc = Pick<Doc, "status" | "version" | "mode" | "llmError" | "refs" | "versions" | "updatedAt"> & { content: SummaryContent; stale: boolean };
type Sums = { calls: number; failed: number; inputTokens: number; outputTokens: number; ms: number };
export type AiUsage = { total: Sums; tasks: (Sums & { name: string })[]; models: (Sums & { name: string; kind: string })[]; daily: { day: string; tokens: number }[]; steps: (Sums & { task: string; step: string })[]; recent: { at: string; task: string; model: string; ok: boolean; error?: string; ms: number; inputTokens: number; outputTokens: number }[] };
export type Health = { database: boolean; ai: boolean; llm: boolean; reports: boolean; model: string | null };

const KEY = "pm-copilot-token";
export const token = { get: () => localStorage.getItem(KEY), set: (t: string) => localStorage.setItem(KEY, t), clear: () => localStorage.removeItem(KEY) };

async function send(method: string, url: string, body?: unknown): Promise<Response> {
  const form = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch("/api" + url, { method, headers: { ...(token.get() ? { Authorization: `Bearer ${token.get()}` } : {}), ...(body && !form ? { "Content-Type": "application/json" } : {}) }, body: form ? body : body ? JSON.stringify(body) : undefined });
  } catch { throw new Error("The server can't be reached. Check that npm run dev is still running."); }
  if (res.ok) return res;
  const message = await res.json().then((b) => b.error as string).catch(() => null);
  if (res.status === 401 && token.get() && !url.startsWith("/auth")) { token.clear(); location.assign("/"); }
  throw new Error(message ?? "The server isn't ready yet. Wait a few seconds and try again.");
}
const json = async <T,>(method: string, url: string, body?: unknown) => (await (await send(method, url, body)).json()) as T;
export const get = <T,>(url: string) => json<T>("GET", url);
export const post = <T,>(url: string, body: unknown = {}) => json<T>("POST", url, body);
export const put = <T,>(url: string, body: unknown) => json<T>("PUT", url, body);
export const patch = <T,>(url: string, body: unknown) => json<T>("PATCH", url, body);
export const del = <T,>(url: string) => json<T>("DELETE", url);
export async function download(url: string) {
  const res = await send("GET", url), link = document.createElement("a");
  link.href = URL.createObjectURL(await res.blob());
  link.download = res.headers.get("Content-Disposition")?.match(/filename="(.+?)"/)?.[1] ?? "document";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
export const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "No date");
export const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
export const reach = (g: { mentions: number; uniqueCustomers: number | null }) => `${plural(g.mentions, "item")}${g.uniqueCustomers !== null ? ` from ${plural(g.uniqueCustomers, "customer")}` : ""}`;
