import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { PROMPT_MS, SLACK_MS, isLate, msLeft } from "../public/pure.js";
import { TIMER_SCHEMA, beginPrompt, lateNow } from "../src/timer-logic.ts";

function db() {
  const d = new DatabaseSync(":memory:");
  d.exec(TIMER_SCHEMA + "CREATE TABLE lock(prompt TEXT, device TEXT, tier INTEGER, points INTEGER, PRIMARY KEY(prompt, device));");
  return (q, ...a) => d.prepare(q).all(...a);
}
const lock = (exec, p, d) => exec("INSERT INTO lock VALUES (?,?,0,10)", p, d);

test("late rule: 25 s plus 5 s slack, and never started is late", () => {
  assert.equal(PROMPT_MS, 25000);
  assert.equal(SLACK_MS, 5000);
  assert.equal(isLate(1000, 1000 + 30000), false); // exactly on the slack edge still counts
  assert.equal(isLate(1000, 1000 + 30001), true);
  assert.equal(isLate(1000, 1000), false);
  assert.equal(isLate(null, 1000), true);
  assert.equal(msLeft(1000, 11000), 15000);
  assert.equal(msLeft(1000, 99000), 0);
});

test("start: first start wins, a repeat returns it", () => {
  const e = db();
  assert.equal(beginPrompt(e, "p1", [], "dev", 5000), 5000);
  assert.equal(beginPrompt(e, "p1", [], "dev", 9000), 5000);
  assert.equal(beginPrompt(e, "p1", [], "other", 9000), 9000);
});

test("start: refused until every earlier prompt is locked", () => {
  const e = db();
  assert.equal(beginPrompt(e, "p2", ["p1"], "dev", 1), null);
  lock(e, "p1", "dev");
  assert.equal(beginPrompt(e, "p2", ["p1"], "dev", 2), 2);
  assert.equal(beginPrompt(e, "p3", ["p1", "p2"], "dev", 3), null);
});

test("late answer: in the window ok and retries keep working, after it or with no start it is late", () => {
  const e = db();
  assert.equal(lateNow(e, "p1", "dev", 1000), true); // no start at all
  beginPrompt(e, "p1", [], "dev", 1000);
  assert.equal(lateNow(e, "p1", "dev", 1000 + 10000), false);
  assert.equal(lateNow(e, "p1", "dev", 1000 + 10000), false); // a retry
  assert.equal(lateNow(e, "p1", "dev", 1000 + 30000), false);
  assert.equal(lateNow(e, "p1", "dev", 1000 + 30001), true);
  lock(e, "p1", "dev");
  assert.equal(lateNow(e, "p1", "dev", 1000 + 99000), false); // locked: a repeat gets its locked result back, not a new miss
});

test("the Worker serves no prompt text from /api/today, and sends it from /api/start", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  const today = src.slice(src.indexOf('"/api/today"'), src.indexOf('"/api/config"'));
  assert.ok(!today.includes("promptsOf") && !/\.text\b/.test(today.replace(/STALE_TEXT/g, "")), "today must not read p.text");
  assert.ok(src.includes('"/api/start"'));
  assert.ok(src.includes("text: p.text"));
});

test("clock: a guess with no start is told apart from a late one (the Worker refuses it without locking)", async () => {
  const { clockOf } = await import("../src/timer-logic.ts");
  const e = db();
  assert.equal(clockOf(e, "p1", "dev", 1000), "none");
  beginPrompt(e, "p1", [], "dev", 1000);
  assert.equal(clockOf(e, "p1", "dev", 1000 + 30000), "open");
  assert.equal(clockOf(e, "p1", "dev", 1000 + 30001), "late");
  lock(e, "p1", "dev");
  assert.equal(clockOf(e, "p1", "dev", 1000 + 30001), "locked");
  lock(e, "p2", "dev"); // a skip with no start still locks (miss:true), and then reads as locked
  assert.equal(clockOf(e, "p2", "dev", 5), "locked");
});

test("the answer route refuses a guess with no start before matching it, and /api/start's `left` is taken after the clock is read", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  const ans = src.slice(src.indexOf('"/api/answer"'), src.indexOf('"/api/reveal"'));
  assert.ok(ans.indexOf("reply.startRequired") > 0 && ans.indexOf("reply.startRequired") < ans.indexOf("valid: false"));
  assert.ok(src.includes("left: msLeft(at, Date.now())"));
});
