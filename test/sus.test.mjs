import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { checkSus } from "../scripts/check-sus.mjs";
import { susGrade, susPublic } from "../src/sus.ts";
import { susNumber, susShare } from "../public/pure.js";

const files = (existsSync("data/sus") ? readdirSync("data/sus") : []).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();

test("every data/sus file passes the checker", { skip: !files.length }, () => {
  // one file per day from sus #1 on, no gaps
  assert.ok(files.length >= 7);
  files.forEach((f, i) => assert.equal(susNumber(f.slice(0, 10)), i + 1, f));
  for (const f of files) assert.deepEqual(checkSus(JSON.parse(readFileSync(`data/sus/${f}`, "utf8")), f), []);
});

test("checker rejects a real brand, a real host and a bad label", { skip: !files.length }, () => {
  const items = JSON.parse(readFileSync(`data/sus/${files[0]}`, "utf8"));
  const bad = structuredClone(items);
  bad[0].body = "Log in to PayPal at https://paypal.com/x"; bad[1].label = "maybe";
  const msgs = checkSus(bad, "x.json").join("\n");
  assert.match(msgs, /real brand "paypal"/);
  assert.match(msgs, /not on a fictional TLD/);
  assert.match(msgs, /label must be/);
});

test("checker rejects bare hosts in from and body", { skip: !files.length }, () => {
  const items = JSON.parse(readFileSync(`data/sus/${files[0]}`, "utf8"));
  const bad = structuredClone(items);
  bad[0].from = "Bank <alerts@realbank-login.com>"; bad[1].body = "Pay at parcel-fee.co/pay";
  const msgs = checkSus(bad, "x.json").join("\n");
  assert.match(msgs, /host realbank-login\.com/);
  assert.match(msgs, /host parcel-fee\.co/);
});

test("public items hide label and tells; grading", { skip: !files.length }, () => {
  const items = JSON.parse(readFileSync(`data/sus/${files[0]}`, "utf8"));
  for (const i of susPublic(items)) assert.ok(!("label" in i) && !("tells" in i));
  const it = items[0];
  const other = it.label === "phish" ? "legit" : "phish";
  assert.equal(susGrade(items, it.id, it.label).correct, true);
  assert.equal(susGrade(items, it.id, other).correct, false);
  assert.equal(susGrade(items, "nope", "phish"), null);
  assert.equal(susGrade(items, it.id, "x"), null);
});

test("number and share text", () => {
  assert.equal(susNumber("2026-11-30"), 1);
  assert.equal(susNumber("2026-12-06"), 7);
  assert.equal(susShare(3, [true, true, false, true, true, true, true, true]), "sus.exe #3 · 7/8\n▓▓░▓▓▓▓▓\nhttps://zero.lookit.space");
});
