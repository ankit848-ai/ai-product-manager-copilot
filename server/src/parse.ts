/** Sends uploaded files to the Python loaders, and suggests which column is which. */
import { ai } from "./ai.ts";

export type Row = Record<string, string>;
export const FIELDS = ["text", "source", "date", "rating", "customerId", "type"] as const;
export type Mapping = Partial<Record<(typeof FIELDS)[number], string>>;

/** CSV and Excel are read with Pandas, PDF with PyPDF and Word with python-docx. */
export const readFile = (name: string, data: Buffer) => ai<Row[]>("/extract", { kind: name.toLowerCase().split(".").pop() ?? "", data: data.toString("base64") });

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
