/** Reads CSV, JSON and text files here, and Excel, PDF and Word files through the Python service. It also suggests which column is which. */
import { parse } from "csv-parse/sync";
import { ai } from "./ai.ts";
import { HttpError } from "./http.ts";

export type Row = Record<string, string>;
export const FIELDS = ["text", "source", "date", "rating", "customerId", "type"] as const;
export type Mapping = Partial<Record<(typeof FIELDS)[number], string>>;

const flat = (v: unknown) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

export function readFile(name: string, data: Buffer): Row[] {
  const text = data.toString("utf8").replace(/^\uFEFF/, "");
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "csv") {
    try { return parse(text, { columns: (h: string[]) => h.map((c, i) => c.trim() || `column ${i + 1}`), skip_empty_lines: true, relax_column_count: true, relax_quotes: true }) as Row[]; }
    catch (err) { throw new HttpError(400, `The CSV could not be read: ${(err as Error).message}`); }
  }
  if (ext === "json") {
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new HttpError(400, "The file is not valid JSON."); }
    if (value && !Array.isArray(value) && typeof value === "object") value = Object.values(value).find(Array.isArray);
    if (!Array.isArray(value)) throw new HttpError(400, "The JSON needs a list of feedback items.");
    return value.map((v) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, flat(x)])) : { text: flat(v) }));
  }
  if (ext === "txt" || ext === "md") return text.split(/\r?\n/).map((l) => ({ text: l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim() })).filter((r) => r.text);
  throw new HttpError(400, "Use a CSV, JSON, TXT, Excel, PDF or Word file.");
}

/** Excel, PDF and Word files are read with Pandas, PyPDF and python-docx. */
export async function readAny(name: string, data: Buffer): Promise<Row[]> {
  const kind = name.toLowerCase().split(".").pop()!;
  return ["xlsx", "pdf", "docx"].includes(kind) ? ai<Row[]>("/extract", { kind, data: data.toString("base64") }) : readFile(name, data);
}

const NAMES: Record<(typeof FIELDS)[number], RegExp> = {
  text: /^(text|feedback(_?text)?|message|comments?|reviews?(_?(text|body))?|summary|description|body|content|issue|details?)$/i,
  source: /^(source|channel|origin|platform)$/i,
  date: /^(date|created(_?(at|on))?|timestamp|time|submitted(_?at)?|review_?date)$/i,
  rating: /^(rating|ratings|rate|stars?|score)$/i,
  customerId: /^(customer|user|account|client|author|reviewer)(_?id)?$/i,
  type: /^(type|category|record_?type|kind|label)$/i,
};

/** Picks columns by name. When several could hold the text, the one with the longest values wins. */
export function suggest(rows: Row[]): Mapping {
  const cols = Object.keys(rows[0] ?? {});
  const sample = rows.slice(0, 200);
  const length = (c: string) => sample.reduce((n, r) => n + (r[c]?.length ?? 0), 0) / Math.max(1, sample.length);
  const key = (c: string) => c.trim().replace(/[\s-]+/g, "_");
  const out: Mapping = {};
  for (const f of FIELDS) {
    const found = cols.filter((c) => NAMES[f].test(key(c)));
    if (found.length) out[f] = f === "text" ? found.sort((a, b) => length(b) - length(a))[0] : found[0];
  }
  if (!out.text) out.text = cols.slice().sort((a, b) => length(b) - length(a))[0];
  return out;
}

export function toDate(value: string | undefined): Date | null {
  const v = value?.trim();
  if (!v) return null;
  const dmy = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); // day first, as in India and Europe
  const d = dmy ? new Date(Date.UTC(+dmy[3], +dmy[2] - 1, +dmy[1])) : new Date(v);
  if (dmy && (d.getUTCMonth() !== +dmy[2] - 1 || d.getUTCDate() !== +dmy[1])) return null;
  return Number.isNaN(+d) || d.getUTCFullYear() < 2000 || +d > Date.now() + 864e5 ? null : d;
}

export function toRating(value: string | undefined): number | null {
  const n = Number.parseFloat(value ?? "");
  return n >= 1 && n <= 5 ? n : null;
}
