const DAY = 864e5;
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const say = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export type Window = { from: Date | null; to: Date | null; label: string; missingRelease?: boolean };

/** Finds the time range in a question, such as "last 30 days", "since 1 Dec 2026" or "since the last release". */
export function timeWindow(question: string, lastRelease: string | null | undefined, now = new Date()): Window {
  const q = question.toLowerCase();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const since = (t: number, label?: string): Window => ({ from: new Date(t), to: null, label: label ?? `since ${say(new Date(t))}` });
  if (/(last|latest|recent|previous|new) (release|version|update)/.test(q)) return lastRelease ? since(Date.parse(lastRelease), `since the last release on ${say(new Date(lastRelease))}`) : { from: null, to: null, label: "", missingRelease: true };
  const rel = q.match(/(?:last|past) (\d+)? ?(day|week|month)s?/);
  if (rel) { const n = Number(rel[1] ?? 1), days = n * { day: 1, week: 7, month: 30 }[rel[2] as "day"]; return since(today - days * DAY, `in the last ${days === 1 ? "day" : `${days} days`}`); }
  const iso = q.match(/(since|after|from|before|until)\s+(\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)? [a-z]{3,9} \d{4})/);
  if (iso) { const t = Date.parse(iso[2].replace(/(\d)(st|nd|rd|th)/, "$1") + (iso[2].includes("-") ? "" : " UTC")); if (!Number.isNaN(t)) return /before|until/.test(iso[1]) ? { from: null, to: new Date(t), label: `before ${say(new Date(t))}` } : since(t); }
  if (/this month/.test(q)) return since(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1), "this month");
  const month = MONTHS.findIndex((m) => new RegExp(`\\b(in|during|since) ${m}\\b`).test(q));
  if (month >= 0) {
    const year = Number(q.match(/\b(20\d{2})\b/)?.[1] ?? now.getUTCFullYear() - (month > now.getUTCMonth() ? 1 : 0));
    const from = new Date(Date.UTC(year, month, 1));
    if (new RegExp(`since ${MONTHS[month]}`).test(q)) return since(+from);
    return { from, to: new Date(Date.UTC(year, month + 1, 1)), label: `in ${MONTHS[month][0].toUpperCase()}${MONTHS[month].slice(1)} ${year}` };
  }
  return { from: null, to: null, label: "in this workspace" };
}
