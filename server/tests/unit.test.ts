import assert from "node:assert/strict";
import { test } from "node:test";
import { suggest, toDate, toRating } from "../src/parse.ts";
import { estimate, score } from "../src/priorities.ts";
import { linkUsage, measure } from "../src/insights.ts";
import { schedule } from "../src/roadmap.ts";
import { timeWindow } from "../src/window.ts";

const even = { reach: 25, impact: 25, confidence: 25, effort: 25 };

test("the longest text column wins, so review titles aren't mistaken for reviews", () => {
  const rows = [{ Review: "super!", Summary: "the battery lasts two days and charges fast", Rate: "5" }, { Review: "bad", Summary: "the camera is blurry in low light", Rate: "1" }];
  assert.deepEqual(suggest(rows), { text: "Summary", rating: "Rate" });
});
test("dates are day first, and impossible values become empty", () => {
  assert.equal(toDate("05/11/2026")?.toISOString().slice(0, 10), "2026-11-05");
  assert.equal(toDate("31/02/2026"), null);
  assert.equal(toDate("soon"), null);
  assert.equal(toRating("9"), null);
});
test("RICE, impact vs effort and custom weights", () => {
  const i = { reach: 20, impact: 2, confidence: 80, effort: 4 }, max = { reach: 20, effort: 4 };
  assert.equal(score(i, "RICE", even, max), 8);
  assert.equal(score(i, "Impact vs Effort", even, max), 0.5);
  const custom = score(i, "Custom", { ...even, effort: 0 }, max);
  assert.ok(custom > 0 && custom <= 100);
});
test("one loud customer doesn't count as wide demand", () => {
  const loud = measure(Array.from({ length: 10 }, () => ({ customerId: "a", sentiment: "negative", date: null, rating: 1 })), null);
  const wide = measure(Array.from({ length: 6 }, (_, n) => ({ customerId: `c${n}`, sentiment: "negative", date: null, rating: 1 })), null);
  assert.equal(loud.uniqueCustomers, 1);
  assert.equal(loud.vocalCustomer, true);
  const s = (g: typeof loud) => score(estimate({ name: "x", ...g }, "pain_point", null).inputs, "RICE", even, { reach: 6, effort: 3 });
  assert.ok(s(wide) > s(loud) * 5);
});
test("missing customer IDs stay unknown", () => assert.equal(measure([{ customerId: null, sentiment: "neutral", date: null, rating: null }], null).uniqueCustomers, null));
test("a request nobody uses is flagged as a conflict", () => {
  const u = linkUsage({ name: "Dark mode", keywords: [] }, [{ feature: "Dark mode", metric: "adoption", value: 0.03 }], true);
  assert.equal(u?.signal, "conflict");
  assert.equal(linkUsage({ name: "Login" }, [{ feature: "Calendar", metric: "adoption", value: 0.5 }], false), null);
});
test("time ranges in questions", () => {
  const now = new Date("2026-12-23T10:00:00Z");
  assert.equal(timeWindow("top complaints since the last release?", "2026-11-23", now).from?.toISOString().slice(0, 10), "2026-11-23");
  assert.equal(timeWindow("top complaints since the last release?", null, now).missingRelease, true);
  assert.equal(timeWindow("issues in the last 30 days", null, now).from?.toISOString().slice(0, 10), "2026-11-23");
  assert.equal(timeWindow("what happened in November?", null, now).to?.toISOString().slice(0, 10), "2026-12-01");
  assert.equal(timeWindow("complaints since 2026-12-01", null, now).from?.toISOString().slice(0, 10), "2026-12-01");
  assert.equal(timeWindow("what do people love?", null, now).from, null);
});
test("roadmap dates follow the order, the effort and the team size", () => {
  const { rows, load } = schedule([{ phase: "Next" as const, effort: 4, n: "b" }, { phase: "Now" as const, effort: 2, n: "a" }, { phase: "Later" as const, effort: 0.25, n: "c" }], new Date("2027-01-04"), 2);
  assert.deepEqual(rows.map((r) => [r.n, r.start.toISOString().slice(0, 10), r.end.toISOString().slice(0, 10)]), [["a", "2027-01-04", "2027-01-10"], ["b", "2027-01-11", "2027-01-24"], ["c", "2027-01-25", "2027-01-25"]]);
  assert.deepEqual(load, { Now: 1, Next: 2, Later: 0.1 });
});
