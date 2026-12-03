import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROOM_RE, cleanNick, finishedDays, handle, join, newRoom, newRoomCode, scoreRows, standings, tick, viewFor } from "../src/room-logic.ts";
import { lanShare, ordinal } from "../public/pure.js";

const day = JSON.parse(readFileSync("test/fixture-day.json", "utf8"));
const p1 = day.prompts[0];
const top = p1.answers.find((a) => a.tier === 5), low = p1.answers.find((a) => a.tier <= 1);
const days = { "2026-11-20": { ...day, day: "2026-11-20", number: 3 }, "2026-11-29": { ...day, day: "2026-11-29", number: 4 } };
const env = (now = 1000) => ({ now, days, today: "2026-11-29", pick: () => 0 });

test("codes: 4 consonants, validated", () => {
  for (let i = 0; i < 50; i++) assert.match(newRoomCode(), ROOM_RE);
  for (const bad of ["ABCD", "bcdf", "BCD", "BCDFG", "BCD1"]) assert.equal(ROOM_RE.test(bad), false);
});

test("nicknames: clean, trimmed, unique", () => {
  assert.equal(cleanNick("  Sam  ", []), "Sam");
  assert.equal(cleanNick("Sam", ["sam"]), "Sam2");
  assert.equal(cleanNick("Sam", ["Sam", "Sam2"]), "Sam3");
  assert.equal(cleanNick("A".repeat(16), ["A".repeat(16)]), "A".repeat(15) + "2");
  for (const bad of ["", "   ", "x".repeat(17), "a<b", "emoji\u{1F600}", 5]) assert.equal(cleanNick(bad, []), null);
});

test("scoring: curated tier points, only-you bonus needs 3+ players, misses are 0", () => {
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ id: "p" + i, nick: "n" + i, score: 0, deep: -1, n: i }));
  const three = scoreRows(p1, mk(3), { p0: top.name, p1: low.name, p2: low.name });
  const r = (id) => three.find((x) => x.id === id);
  assert.equal(r("p0").points, 100 + 10); assert.ok(r("p0").only);
  assert.equal(r("p1").points, [10, 25, 40, 60, 85, 100][low.tier]); assert.ok(!r("p1").only);
  const two = scoreRows(p1, mk(2), { p0: top.name, p1: "zzzz nothing" });
  assert.equal(two.find((x) => x.id === "p0").points, 100); // room of 2: no bonus
  assert.deepEqual(two.find((x) => x.id === "p1"), { id: "p1", nick: "n1", guess: "zzzz nothing", name: null, tier: -1, ring: "miss", points: 0, only: false });
});

test("classic LAN scores an unambiguous correction at reveal and treats an ambiguous prefix as a miss", () => {
  const answers = ["Spaghetti", "John Smith", "John Connor"].map((name) => ({ ...low, name, aliases: [] }));
  const players = [{ id: "a", nick: "Ann" }, { id: "b", nick: "Bob" }];
  const rows = scoreRows({ ...p1, answers }, players, { a: "spagetti", b: "john" });
  assert.equal(rows.find((row) => row.id === "a").name, "Spaghetti");
  assert.equal(rows.find((row) => row.id === "b").points, 0);
});

test("standings: score, then deepest hit, then join order", () => {
  const P = (id, score, deep, n) => ({ id, score, deep, n });
  assert.deepEqual(standings([P("c", 50, 1, 2), P("a", 50, 1, 0), P("b", 50, 3, 1), P("d", 90, 0, 3)]).map((p) => p.id), ["d", "b", "a", "c"]);
});

test("finishedDays never lists today, the playing day or the future", () => {
  assert.deepEqual(finishedDays(["2026-11-20", "2026-11-28", "2026-11-29", "2026-12-05"], "2026-11-29"), ["2026-11-20", "2026-11-28"]);
  assert.deepEqual(finishedDays(["2026-11-20", "2026-12-05"], "2026-11-29"), []); // 11-20 is the fallback day being served
});

test("a room plays start to done through the message handler, with no leaks", () => {
  const s = newRoom("host-device-1", 0);
  const a = join(s, "device-aaaa1", "Ann"), b = join(s, "device-bbbb2", "Bob"), c = join(s, "device-cccc3", "Cy");
  assert.equal(join(s, "device-aaaa1", "Other").id, a.id); // rejoin keeps the player
  assert.equal(handle(s, { host: true }, { t: "start", day: "2026-11-29" }, env()), "no such finished day"); // today is refused
  assert.equal(handle(s, { host: false, id: a.id }, { t: "start" }, env()), "unknown message"); // players cannot start
  assert.equal(handle(s, { host: true }, { t: "start", day: "random" }, env(1000)), null);
  assert.equal(s.day, "2026-11-20"); assert.equal(s.deadline, 26000);
  assert.equal(join(s, "device-late99", "Late"), "the game has started");

  handle(s, { host: false, id: a.id }, { t: "answer", guess: low.name }, env(2000));
  handle(s, { host: false, id: a.id }, { t: "answer", guess: top.name }, env(3000)); // last answer counts
  handle(s, { host: false, id: b.id }, { t: "answer", guess: low.name }, env(4000));
  assert.equal(handle(s, { host: false, id: c.id }, { t: "answer", guess: top.name }, env(26000)), "time is up");
  const during = JSON.stringify(viewFor(s, { host: true }, env(5000)));
  assert.ok(!during.includes(top.name) && !during.includes(low.name), "no answers before the reveal");
  assert.equal(viewFor(s, { host: true }, env(5000)).answered, 2);
  assert.equal(viewFor(s, { host: false, id: a.id }, env(5000)).you.guess, top.name);

  assert.equal(tick(s, days[s.day], 25999), false);
  assert.equal(tick(s, days[s.day], 26000), true);
  assert.equal(s.phase, "reveal");
  const v = viewFor(s, { host: false, id: a.id }, env(26000));
  assert.equal(v.rows.length, 3); assert.equal(v.you.row.points, 110); assert.equal(v.you.rank, 1);

  for (let i = 1; i < day.prompts.length; i++) {
    assert.equal(handle(s, { host: true }, { t: "next" }, env(30000)), null);
    assert.equal(s.phase, "prompt"); assert.equal(s.idx, i);
    tick(s, days[s.day], 99999);
  }
  handle(s, { host: true }, { t: "next" }, env());
  assert.equal(s.phase, "done");
  const fin = viewFor(s, { host: true }, env());
  assert.equal(fin.standings[0].nick, "Ann");
  assert.equal(handle(s, { host: true }, { t: "kick", id: b.id }, env()), null);
  assert.equal(join(s, "device-bbbb2", "Bob"), "you were removed from this room");
});

test("share line and ordinals", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "103rd"]);
  assert.equal(lanShare(3, 1, 12), "LAN party · Bugillion #3 · 1st of 12");
});

test("honeypot in a LAN room: flat 5 points, no only-you bonus", () => {
  const prompt = { ...p1, answers: p1.answers.map((a) => (a === low ? { ...a, tier: 4, honeypot: true } : a)) };
  const players = Array.from({ length: 3 }, (_, i) => ({ id: "p" + i, nick: "n" + i, score: 0, deep: -1, n: i }));
  const r = scoreRows(prompt, players, { p0: low.name }).find((x) => x.id === "p0");
  assert.deepEqual([r.points, r.tier, r.ring, r.only, r.honeypot], [5, 0, "honeypot", false, true]);
});

test("the plain-words line is sent during a prompt only", () => {
  const withPlain = { ...days["2026-11-20"], prompts: days["2026-11-20"].prompts.map((p) => ({ ...p, plain: "in plain words" })) };
  const e = { ...env(), days: { ...days, "2026-11-20": withPlain } };
  const s = newRoom("host-device-1", 0);
  join(s, "device-aaaa1", "Ann");
  assert.equal(viewFor(s, { host: true }, e).promptPlain, null);
  handle(s, { host: true }, { t: "start", day: "2026-11-20" }, e);
  assert.equal(viewFor(s, { host: true }, e).promptPlain, "in plain words");
  tick(s, withPlain, 99999);
  assert.equal(viewFor(s, { host: true }, e).promptPlain, null);
});
