/** MongoDB collections from the SRS. Everything except users carries workspaceId. */
import { Schema, model, type InferSchemaType, type HydratedDocument } from "mongoose";

const id = Schema.Types.ObjectId;
const ws = { type: id, ref: "Workspace", required: true, index: true } as const;
const made = { timestamps: { createdAt: true, updatedAt: false } } as const;

const userSchema = new Schema({ name: { type: String, required: true }, email: { type: String, required: true, unique: true }, passwordHash: { type: String, required: true } }, made);
export const User = model("User", userSchema);

const workspaceSchema = new Schema({
  name: { type: String, required: true },
  ownerId: { type: id, required: true },
  members: [{ _id: false, userId: { type: id, required: true }, role: { type: String, enum: ["Admin", "PM", "Viewer"], required: true } }],
  lastRelease: { type: String, default: null },
  nextRef: { type: Number, default: 1 },
  framework: { type: String, enum: ["RICE", "Impact vs Effort", "Custom"], default: "RICE" },
  weights: { reach: { type: Number, default: 30 }, impact: { type: Number, default: 40 }, confidence: { type: Number, default: 15 }, effort: { type: Number, default: 15 } },
  roadmap: { teamSize: { type: Number, default: 2 }, startDate: Date },
  analysis: { at: Date, method: String, embeddingModel: String, llmError: String, ungrouped: { type: Number, default: 0 } },
}, made);
workspaceSchema.index({ "members.userId": 1 });
export const Workspace = model("Workspace", workspaceSchema);

const importSchema = new Schema({
  workspaceId: ws, fileName: String, sourceType: String,
  status: { type: String, enum: ["queued", "running", "completed", "failed"], default: "queued" },
  rowsTotal: { type: Number, default: 0 }, rowsAccepted: { type: Number, default: 0 }, rowsRejected: { type: Number, default: 0 }, duplicates: { type: Number, default: 0 }, piiMasked: { type: Number, default: 0 },
  rejections: [{ _id: false, row: Number, reason: String, text: String }], error: String,
}, { ...made, collection: "imports" });
export const Import = model("Import", importSchema);

const feedbackSchema = new Schema({
  workspaceId: ws, importId: { type: id, index: true }, ref: { type: String, required: true },
  rawText: { type: String, required: true }, cleanText: String, // rawText keeps the original wording with personal details masked
  source: String, customerId: { type: String, default: null }, rating: { type: Number, default: null }, date: { type: Date, default: null },
  language: String, category: String, sentiment: String, sentimentScore: Number, needsReview: Boolean, piiMasked: Number, fingerprint: String,
  embedding: { store: String, model: String }, // the vector itself is in ChromaDB under this item's id
}, { ...made, collection: "feedback" });
feedbackSchema.index({ workspaceId: 1, fingerprint: 1 });
feedbackSchema.index({ workspaceId: 1, date: -1 });
export const Feedback = model("Feedback", feedbackSchema);

/** Pain points and feature requests share one shape, so both can be ranked and written up. */
const groupFields = {
  workspaceId: ws, name: { type: String, required: true }, summary: String, keywords: [String], feedbackIds: [{ type: id }], exampleIds: [{ type: id }],
  mentions: Number, uniqueCustomers: { type: Number, default: null }, topCustomerShare: { type: Number, default: null }, vocalCustomer: { type: Boolean, default: false },
  severity: { level: String, share: Number, note: String },
  sentiment: { negative: Number, neutral: Number, positive: Number }, trend: { recent: Number, previous: Number, direction: String }, edited: { type: Boolean, default: false },
};
export const Theme = model("Theme", new Schema(groupFields, made));
export const FeatureRequest = model("FeatureRequest", new Schema(groupFields, { ...made, collection: "featureRequests" }));

export const Analytics = model("Analytics", new Schema({ workspaceId: ws, feature: String, metric: String, value: Number, period: String }, { ...made, collection: "analytics" }));

const inputs = { reach: Number, impact: Number, confidence: Number, effort: Number } as const;
const prioritySchema = new Schema({
  workspaceId: ws, itemId: { type: id, required: true }, kind: { type: String, enum: ["pain_point", "feature_request"] }, name: String,
  inputs: new Schema(inputs, { _id: false }), overrides: { type: new Schema(inputs, { _id: false }), default: {} },
  framework: String, score: Number, reasoning: String, decision: { type: String, enum: ["Undecided", "Approved", "Rejected"], default: "Undecided" },
  history: [{ _id: false, userId: id, userName: String, at: Date, change: String, reason: String }],
}, { timestamps: true });
prioritySchema.index({ workspaceId: 1, itemId: 1 }, { unique: true });
export const Priority = model("Priority", prioritySchema);

const documentSchema = new Schema({
  workspaceId: ws, type: { type: String, enum: ["PRD", "Summary"], default: "PRD" }, featureId: { type: id, default: null }, kind: String, title: String, content: Schema.Types.Mixed,
  citations: [{ type: id }], generatedAt: Date, version: { type: Number, default: 1 }, status: { type: String, enum: ["Draft", "Approved"], default: "Draft" }, mode: String, llmError: String,
  versions: [{ _id: false, version: Number, at: Date, by: String, note: String, title: String, content: Schema.Types.Mixed }],
}, { timestamps: true });
export const Doc = model("Document", documentSchema);

export const ChatMessage = model("ChatMessage", new Schema({ workspaceId: ws, userId: { type: id, required: true }, question: String, answer: Schema.Types.Mixed, citations: [{ type: id }] }, { ...made, collection: "chatMessages" }));

const roadmapSchema = new Schema({
  workspaceId: ws, featureId: { type: id, required: true }, phase: { type: String, enum: ["Now", "Next", "Later"], required: true }, startDate: Date, endDate: Date, order: { type: Number, default: 0 },
  reason: String, moved: { type: Boolean, default: false },
}, { timestamps: true, collection: "roadmapItems" });
roadmapSchema.index({ workspaceId: 1, featureId: 1 }, { unique: true });
export const RoadmapItem = model("RoadmapItem", roadmapSchema);

/** One row per AI step. Only timings, model names and counts are kept, never the text. Rows are removed after 90 days. */
const eventSchema = new Schema({
  workspaceId: { ...ws, index: false }, run: String, task: String, kind: { type: String, enum: ["model", "embedding", "step"] }, step: String, model: String, ok: Boolean, error: String,
  ms: Number, inputTokens: { type: Number, default: 0 }, outputTokens: { type: Number, default: 0 }, items: Number,
}, { ...made, collection: "aiEvents" });
eventSchema.index({ workspaceId: 1, createdAt: -1 });
eventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 });
export const AiEvent = model("AiEvent", eventSchema);

const jobSchema = new Schema({
  workspaceId: ws, type: { type: String, enum: ["import", "analysis"] }, status: { type: String, enum: ["queued", "running", "completed", "failed"], default: "queued", index: true },
  progress: { type: String, default: "Waiting to start" }, attempts: { type: Number, default: 0 }, payload: Schema.Types.Mixed, error: String,
}, { timestamps: true });
export const Job = model("Job", jobSchema);

export type WorkspaceDoc = HydratedDocument<InferSchemaType<typeof workspaceSchema>>;
export type FeedbackRow = InferSchemaType<typeof feedbackSchema> & { _id: { toString(): string } };
export type Kind = "pain_point" | "feature_request";
