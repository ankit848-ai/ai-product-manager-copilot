import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, suggest, toDate, toRating } from "../src/parse.ts";
import { estimate, score } from "../src/priorities.ts";
import { linkUsage, measure } from "../src/insights.ts";
import { timeWindow } from "../src/window.ts";

const even = { reach: 25, impact: 25, confidence: 25, effort: 25 };

test("the longest text column wins, so review titles aren't mistaken for reviews", () => {
  const rows = readFile("r.csv", Buffer.from("Review,Summary,Rate\nsuper!,the battery lasts two days and charges fast,5\nbad,the camera is blurry in low light,1\n"));
  assert.deepEqual(suggest(rows), { text: "Summary", rating: "Rate" });
});
test("JSON and text files are read", () => {
  assert.equal(readFile("a.json", Buffer.from('{"items":[{"message":"hi there","n":1}]}'))[0].message, "hi there");
  assert.deepEqual(readFile("a.txt", Buffer.from("- first note\n\n2. second note")).map((r) => r.text), ["first note", "second note"]);
  assert.throws(() => readFile("a.exe", Buffer.from("x")), /CSV, JSON or TXT/);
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
