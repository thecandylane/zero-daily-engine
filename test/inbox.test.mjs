import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addClaim, addIdea, cleanHandle, cleanText, DAY_CAPS, IP_CAPS, ipGroup, ipKey, listIdeas, parseIdea, promptReport, purge, recordMiss, SCHEMA } from "../src/inbox-logic.ts";
import { checkDay } from "../scripts/check-day.mjs";
import { accept, safe, siteOrigin, withAnswer } from "../scripts/zeroday.mjs";
import { creditLine, promptByLine } from "../public/pure.js";

/** The same `exec` the Durable Object injects, over an in-memory database. */
function db() {
  const d = new DatabaseSync(":memory:");
  d.exec(SCHEMA);
  return (q, ...args) => d.prepare(q).all(...args);
}
const day = "2026-12-05";
// Unless a test says otherwise, every device sends from its own address.
const miss = (exec, device, guess, now = 1000, prompt = "p1", ip = device) => recordMiss(exec, { day, prompt, device, guess, ip }, now);

test("miss log: normalised text, counts per device once, first seen kept", () => {
  const exec = db();
  assert.equal(miss(exec, "device-a", "  Capital-One! ", 1000), true);
  assert.equal(miss(exec, "device-b", "capital one", 2000), true);
  assert.equal(miss(exec, "device-a", "CAPITAL ONE", 3000), false); // the same device again
  assert.equal(miss(exec, "device-a", "?!", 3000), false); // empty after normalising
  assert.deepEqual(promptReport(exec, day, "p1").misses, [{ text: "capitalone", ips: 2, count: 2, first: new Date(1000).toISOString() }]);
  assert.deepEqual(promptReport(exec, day, "p2").misses, []);
});

test("miss log: 60 characters, 3 texts per prompt per device per day", () => {
  const exec = db();
  miss(exec, "device-a", "x".repeat(100));
  assert.equal(promptReport(exec, day, "p1").misses[0].text.length, 60);
  assert.equal(miss(exec, "device-a", "two"), true);
  assert.equal(miss(exec, "device-a", "three"), true);
  assert.equal(miss(exec, "device-a", "four"), false);
  assert.equal(miss(exec, "device-a", "four", 1000, "p2"), true); // another prompt has its own three
  assert.equal(recordMiss(exec, { day: "2026-12-06", prompt: "p1", device: "device-a", guess: "four", ip: "x" }, 1), true); // and another day
});

test("miss log and claims stop at their own day caps", () => {
  const exec = db();
  exec("INSERT INTO cap VALUES (?,'miss',?)", day, DAY_CAPS.miss);
  assert.equal(miss(exec, "device-a", "late"), false);
  assert.deepEqual(promptReport(exec, day, "p1").misses, []);
  const c = { day, prompt: "p1", device: "device-a", text: "late", handle: null, ip: "x" };
  assert.equal(addClaim(exec, c, 1), "ok"); // a full miss log does not block claims
  exec("UPDATE cap SET n=? WHERE day=? AND kind='claim'", DAY_CAPS.claim, day);
  assert.equal(addClaim(exec, { ...c, device: "device-b" }, 2), "cap");
});

test("claims: one per prompt per device per day, oldest first, no device ids in the report", () => {
  const exec = db();
  const c = { day, prompt: "p1", device: "device-a", text: "Capital One", handle: "Sam", ip: "x" };
  assert.equal(addClaim(exec, c, 5000), "ok");
  assert.equal(addClaim(exec, { ...c, text: "other" }, 6000), "dup");
  assert.equal(addClaim(exec, { ...c, prompt: "p2" }, 6000), "ok");
  assert.equal(addClaim(exec, { ...c, device: "device-b", handle: null }, 4000), "ok");
  const r = promptReport(exec, day, "p1").claims;
  assert.deepEqual(r, [{ text: "Capital One", handle: null, at: new Date(4000).toISOString() }, { text: "Capital One", handle: "Sam", at: new Date(5000).toISOString() }]);
});

test("typed text and handles are cleaned", () => {
  assert.equal(cleanText("  a\u0000b\u001b[31m ‮ c\n ", 60), "a b [31m c");
  assert.equal(cleanText("y".repeat(80), 60).length, 60);
  assert.equal(cleanText(42, 60), "");
  assert.equal(cleanHandle(undefined), null);
  assert.equal(cleanHandle("   "), null);
  assert.equal(cleanHandle(" Sam "), "Sam");
  assert.equal(cleanHandle("<b>"), undefined);
  assert.equal(cleanHandle("x".repeat(17)), undefined);
  assert.equal(creditLine("Sam"), "0-day by Sam");
  assert.equal(safe("a\u001b]0;x\u0007b"), "a ]0;x b");
});

test("zeroday: the token only goes to https or this machine", () => {
  assert.equal(siteOrigin("https://example.org/path"), "https://example.org");
  assert.equal(siteOrigin("http://localhost:8787"), "http://localhost:8787");
  assert.throws(() => siteOrigin("http://example.org"));
  assert.throws(() => siteOrigin("not a url"));
});

test("zeroday accept: appends a credited answer, and writes nothing the checker refuses", { skip: !existsSync(`data/days/${day}.json`) }, () => {
  const dir = mkdtempSync(join(tmpdir(), "zd-"));
  try {
    const path = join(dir, `${day}.json`);
    copyFileSync(`data/days/${day}.json`, path);
    const before = readFileSync(path, "utf8");
    const a = { name: "Zzyzx Exchange heist", tier: 3, blurb: "A made-up entry for this test.", source: "https://example.org/", credit: "Sam" };
    for (const bad of [{ ...a, credit: "<Sam>" }, { ...a, credit: " Sam" }, { ...a, credit: "" }, { ...a, tier: 5 }, { ...a, source: "nope" }]) {
      assert.notDeepEqual(accept(path, day, "p1", bad), [], JSON.stringify(bad));
      assert.equal(readFileSync(path, "utf8"), before);
    }
    assert.throws(() => accept(path, day, "p9", a), /no prompt p9/);
    assert.deepEqual(accept(path, day, "p1", a), []);
    const d = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual(d.prompts[0].answers.at(-1), { name: a.name, aliases: [], tier: 3, blurb: a.blurb, source: a.source, credit: "Sam" });
    assert.deepEqual(checkDay(d, `${day}.json`), []);
    assert.equal("credit" in withAnswer(d, "p1", { ...a, name: "x", credit: undefined }).prompts[0].answers.at(-1), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("prompt ideas: limits on every field", () => {
  assert.deepEqual(parseIdea({ idea: " Name a  port ", examples: ["22", "", "443"], handle: "Sam" }), { idea: "Name a port", examples: ["22", "443"], handle: "Sam" });
  assert.deepEqual(parseIdea({ idea: "x".repeat(100) }), { idea: "x".repeat(100), examples: [], handle: null });
  for (const bad of [{}, { idea: "ab" }, { idea: "x".repeat(101) }, { idea: "x".repeat(5000) }, { idea: "Name a port", examples: ["a", "b", "c", "d"] },
    { idea: "Name a port", examples: ["y".repeat(41)] }, { idea: "Name a port", examples: "22" }, { idea: "Name a port", examples: [22] }, { idea: "Name a port", handle: "<x>" }]) {
    assert.equal(typeof parseIdea(bad), "string", JSON.stringify(bad));
  }
});

test("prompt ideas: 3 per device per day, newest first, no device ids listed", () => {
  const exec = db();
  const i = { day, device: "device-a", idea: "Name a port", examples: ["22"], handle: null, ip: "x" };
  assert.deepEqual([1, 2, 3, 4].map((n) => addIdea(exec, { ...i, idea: `idea ${n}` }, n)), ["ok", "ok", "ok", "limit"]);
  assert.equal(addIdea(exec, { ...i, device: "device-b" }, 5), "ok");
  assert.equal(addIdea(exec, { ...i, day: "2026-12-06" }, 6), "ok");
  const all = listIdeas(exec, Number.MAX_SAFE_INTEGER);
  assert.deepEqual(all.map((x) => x.id), [5, 4, 3, 2, 1]);
  assert.deepEqual(all.at(-1), { id: 1, day, at: new Date(1).toISOString(), idea: "idea 1", examples: ["22"], handle: null });
  assert.equal(listIdeas(exec, 3).length, 2);
  exec("UPDATE cap SET n=? WHERE day=? AND kind='idea'", DAY_CAPS.idea, day);
  assert.equal(addIdea(exec, { ...i, device: "device-c" }, 7), "cap");
});

test("checkDay: a prompt credit follows the nickname rules", { skip: !existsSync(`data/days/${day}.json`) }, () => {
  const d = JSON.parse(readFileSync(`data/days/${day}.json`, "utf8"));
  const run = (credit) => { const c = structuredClone(d); c.prompts[0].credit = credit; return checkDay(c, `${day}.json`).join("\n"); };
  assert.equal(run("Sam_2"), "");
  for (const bad of ["", "<Sam>", "x".repeat(17), 7, " Sam"]) assert.match(run(bad), /p1: credit must be/, String(bad));
  assert.equal(promptByLine("Sam"), "prompt by Sam");
});

test("per-address caps: made-up devices stop at the address's cap and leave the day's room alone", () => {
  const exec = db();
  const n = (kind) => exec("SELECT n FROM cap WHERE day=? AND kind=?", day, kind)[0].n;
  const results = Array.from({ length: IP_CAPS.miss + 5 }, (_, i) => miss(exec, `fake-${i}`, "junk", 1, "p1", "one"));
  assert.equal(results.filter(Boolean).length, IP_CAPS.miss);
  assert.equal(n("miss"), IP_CAPS.miss);
  const claims = Array.from({ length: IP_CAPS.claim + 1 }, (_, i) => addClaim(exec, { day, prompt: "p1", device: `fake-${i}`, text: "x", handle: null, ip: "one" }, i));
  assert.deepEqual([claims.at(-2), claims.at(-1), n("claim")], ["ok", "ipcap", IP_CAPS.claim]);
  const ideas = Array.from({ length: IP_CAPS.idea + 1 }, (_, i) => addIdea(exec, { day, device: `fake-${i}`, idea: "Name a port", examples: [], handle: null, ip: "one" }, i));
  assert.deepEqual([ideas.at(-2), ideas.at(-1), n("idea")], ["ok", "limit", IP_CAPS.idea]);
  assert.equal(miss(exec, "honest", "junk", 2, "p1", "two"), true);
});

test("the owner's misses rank by distinct addresses, not devices", () => {
  const exec = db();
  for (const d of ["a", "b", "c"]) miss(exec, d, "spam", 1, "p1", "one");
  for (const d of ["d", "e"]) miss(exec, d, "real", 2, "p1", d);
  assert.deepEqual(promptReport(exec, day, "p1").misses.map((m) => [m.text, m.ips, m.count]), [["real", 2, 2], ["spam", 1, 3]]);
});

test("addresses: IPv6 counts by /48; the stored key is salted per instance and day", async () => {
  assert.equal(ipGroup("203.0.113.7"), "203.0.113.7");
  assert.equal(ipGroup("2001:db8:7:1::5"), ipGroup("2001:0DB8:0007:ffff:ffff:1:2:3"));
  assert.notEqual(ipGroup("2001:db8:1::5"), ipGroup("2001:db8:2::5"));
  assert.equal(ipGroup("2001:db8::1"), "2001:db8:0");
  const exec = db(), k = await ipKey(exec, day, "203.0.113.7");
  assert.match(k, /^[0-9a-f]{32}$/);
  assert.equal(await ipKey(exec, day, "203.0.113.7"), k);
  assert.notEqual(await ipKey(exec, "2026-12-06", "203.0.113.7"), k);
  assert.notEqual(await ipKey(db(), day, "203.0.113.7"), k);
});

test("purge: finished days lose salt and address rows, keep their address counts; today is untouched", async () => {
  const exec = db(), next = "2026-12-06";
  const old = await ipKey(exec, day, "203.0.113.7"), now = await ipKey(exec, next, "203.0.113.7");
  for (const d of ["a", "b"]) miss(exec, d, "real", 1, "p1", d);
  recordMiss(exec, { day: next, prompt: "p1", device: "c", guess: "fresh", ip: now }, 2);
  const count = (t) => exec(`SELECT COUNT(*) AS n FROM ${t}`)[0].n;
  assert.equal(purge(exec, day), true); // the day is not over yet
  assert.deepEqual([count("salt"), count("miss_ip"), count("ip_cap")], [2, 3, 3]);
  assert.equal(purge(exec, next), true);
  assert.deepEqual([count("salt"), count("miss_ip"), count("ip_cap")], [1, 1, 1]);
  assert.equal(promptReport(exec, day, "p1").misses[0].ips, 2);
  assert.equal(await ipKey(exec, next, "203.0.113.7"), now);
  miss(exec, "d", "real", 3, "p1", "d"); // a late write (the serving day can be an old file) adds to the kept count
  assert.equal(promptReport(exec, day, "p1").misses[0].ips, 3);
  assert.equal(purge(exec, "2026-12-07"), false);
  assert.equal(promptReport(exec, day, "p1").misses[0].ips, 3);
  assert.notEqual(await ipKey(exec, day, "203.0.113.7"), old); // a new salt: the old hash cannot be made again
});
