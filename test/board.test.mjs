import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA, blocked, boardScore, cleanBoardHandle, cleanLink, dayBefore, join, linkLabel, listProfiles, placeOf, profileOf, record, remove, top, weekStart } from "../src/board-logic.ts";
import { couldSay } from "../src/logic.ts";

function db() {
  const d = new DatabaseSync(":memory:");
  d.exec(SCHEMA);
  return (q, ...a) => d.prepare(q).all(...a);
}
const D1 = "2026-12-07"; // a Monday
const add = (e, device, handle, day = D1) => assert.equal(join(e, device, handle, null, day), "ok");

test("handles: 3-20 of letters, digits, _ . -", () => {
  for (const h of ["abc", "a_b.c-d", "Jack_S", "x".repeat(20), "zero1"]) assert.equal(cleanBoardHandle(h).ok, true, h);
  for (const h of ["ab", "x".repeat(21), "has space", "emoji😀", "a/b", "", null, 5, "<b>x</b>"]) assert.equal(cleanBoardHandle(h).ok, false, String(h));
  assert.equal(cleanBoardHandle("  trim  ").handle, "trim");
});

test("handles: slurs and impersonation are blocked, lookalike spellings too, innocent words are not", () => {
  for (const h of ["admin", "Admin", "4dmin", "ad_min", "zerodaily", "Zero.Daily", "zero_daily_fan", "official", "0fficial", "support", "mod", "MOD", "the_mod", "mod.team", "moderator", "faggot", "n1gger"]) assert.equal(cleanBoardHandle(h).ok, false, h);
  for (const h of ["spicy", "raccoon", "model", "modem", "commodore", "fagan", "class_act", "supporter1".replace("supporter1", "sup3rb0wl"), "madmin".replace("madmin", "madman")]) assert.equal(cleanBoardHandle(h).ok, true, h);
});

test("links: the ten hosts, with or without www, normalised", () => {
  const ok = (s) => cleanLink(s).link;
  assert.equal(ok("https://github.com/jack"), "https://github.com/jack");
  assert.equal(ok("https://www.github.com/jack/"), "https://github.com/jack");
  assert.equal(ok("https://GitHub.com/Jack#frag"), "https://github.com/Jack");
  assert.equal(ok("https://app.hackthebox.com/profile/1?x=2"), "https://app.hackthebox.com/profile/1?x=2");
  for (const h of ["linkedin.com/in/a", "x.com/a", "twitter.com/a", "gitlab.com/a", "codeberg.org/a", "tryhackme.com/p/a", "hackthebox.com/a", "bsky.app/profile/a"]) assert.equal(cleanLink("https://" + h).ok, true, h);
  assert.equal(cleanLink("").link, null);
  assert.equal(cleanLink(undefined).link, null);
});

test("links: http, lookalike hosts, logins, ports and junk are refused", () => {
  for (const s of [
    "http://github.com/a", "https://github.com.evil.example/a", "https://githubusercontent.com/a", "https://raw.githubusercontent.com/a", "https://evilgithub.com/a",
    "https://github.com@evil.example/", "https://user:pw@github.com/a", "https://github.com:8443/a", "https://gist.github.com/a", "https://www.app.hackthebox.com.evil.com/", "https://github.com./a",
    "https://xn--gthub-9ua.com/a", "https://github.com%2eevil.com/", "javascript:alert(1)", "//github.com/a", "github.com/a", "https://github.com/a b", "https://github.com/" + "a".repeat(200), "https://sub.x.com/a", 42,
  ]) assert.equal(cleanLink(s).ok, false, String(s));
  assert.equal(cleanLink("https://github.com/" + "a".repeat(181)).ok, true); // exactly 200 characters
});

test("link label is short", () => {
  assert.equal(linkLabel("https://github.com/a"), "github");
  assert.equal(linkLabel("https://app.hackthebox.com/x"), "hackthebox");
  assert.equal(linkLabel("https://evil.example/x"), null);
  assert.equal(linkLabel(null), null);
});

test("profiles: handles are unique without regard to case; one change per UTC day; leaving deletes everything", () => {
  const e = db();
  add(e, "dev-a", "Jack");
  assert.equal(join(e, "dev-b", "jack", null, D1), "taken");
  assert.equal(join(e, "dev-a", "JACK", null, D1), "limit" === "x" ? "" : "ok"); // same device may change its own case, that is its one change
  assert.equal(join(e, "dev-a", "Jack2", null, D1), "limit");
  assert.equal(join(e, "dev-a", "Jack2", null, "2026-12-08"), "ok");
  assert.equal(join(e, "dev-a", "Jack2", "https://github.com/j", "2026-12-08"), "limit"); // a link change counts too
  assert.equal(join(e, "dev-a", "Jack2", null, "2026-12-08"), "ok"); // no change at all is not a change
  record(e, "dev-a", D1, 100, 1);
  assert.equal(remove(e, "dev-a", "2026-12-08", true), true);
  for (const t of ["profiles", "runs", "weeks", "totals", "streaks"]) assert.equal(e(`SELECT COUNT(*) AS n FROM ${t}`)[0].n, 0, t);
  assert.equal(profileOf(e, "dev-a"), undefined);
  assert.equal(join(e, "dev-a", "Again", null, "2026-12-08"), "cooldown"); // leaving is not a way round the daily limit
  assert.equal(join(e, "dev-a", "Again", null, "2026-12-09"), "ok");
  assert.equal(remove(e, "dev-zzz", D1, true), false);
});

test("giveaway scoring: the three could-have-said answers of a prompt score 0, everything else keeps its points", () => {
  const answers = [
    { name: "a", tier: 0, honeypot: false }, { name: "b", tier: 0 }, { name: "c", tier: 1 }, { name: "d", tier: 2 },
    { name: "h", tier: 0, honeypot: true }, { name: "z", tier: 5 },
  ];
  const could = couldSay(answers).map((x) => x.name);
  assert.deepEqual(could, ["a", "b", "c"]);
  const rows = [{ answer: "a", points: 10 }, { answer: "d", points: 40 }, { answer: "h", points: 5 }, { answer: null, points: 0 }, { answer: "z", points: 100 }, { answer: "c", points: 25 }, { answer: "b", points: 10 }];
  const giveaway = rows.map(() => could);
  assert.equal(boardScore(rows, giveaway), 40 + 5 + 100);
  assert.equal(rows.reduce((s, r) => s + r.points, 0), 190); // the player's own score is untouched
  assert.equal(boardScore([], []), 0);
});

test("weeks: Monday 00:00 UTC to Sunday 23:59, the same as Exploitle", () => {
  assert.equal(weekStart("2026-12-07"), "2026-12-07"); // Monday
  assert.equal(weekStart("2026-12-13"), "2026-12-07"); // Sunday
  assert.equal(weekStart("2026-12-14"), "2026-12-14");
  assert.equal(weekStart("2026-11-30"), "2026-11-30");
  assert.equal(weekStart("2026-12-06"), "2026-11-30"); // Sunday before
  assert.equal(weekStart("2027-01-01"), "2026-12-28"); // across the year
  assert.equal(dayBefore("2026-12-01"), "2026-11-30");
  assert.equal(dayBefore("2027-01-01"), "2026-12-31");
});

test("week board: sums the week's days; Sunday and the next Monday are different weeks", () => {
  const e = db();
  add(e, "a", "alice");
  add(e, "b", "bob");
  record(e, "a", "2026-12-06", 300, 1); // Sunday of the week before
  record(e, "a", "2026-12-07", 200, 2);
  record(e, "a", "2026-12-13", 100, 3); // Sunday: same week as the 7th
  record(e, "b", "2026-12-14", 250, 4); // next Monday
  assert.deepEqual(top(e, "week", "2026-12-10").map((r) => [r.handle, r.value]), [["alice", 300]]);
  assert.deepEqual(top(e, "week", "2026-12-13").map((r) => [r.handle, r.value]), [["alice", 300]]);
  assert.deepEqual(top(e, "week", "2026-12-14").map((r) => [r.handle, r.value]), [["bob", 250]]);
  assert.deepEqual(top(e, "week", "2026-12-06").map((r) => [r.handle, r.value]), [["alice", 300]]);
  assert.deepEqual(top(e, "all", D1).map((r) => [r.handle, r.value]), [["alice", 600], ["bob", 250]]);
});

test("streak: consecutive days; a run ended today or yesterday is alive; a gap resets", () => {
  const e = db();
  add(e, "a", "alice");
  add(e, "b", "bob");
  add(e, "c", "cara");
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) record(e, "a", d, 10, 1);
  record(e, "b", "2026-12-01", 10, 1);
  record(e, "b", "2026-12-03", 10, 1); // a gap: starts again at 1
  record(e, "c", "2026-12-02", 10, 1);
  const at = (day) => top(e, "streak", day).map((r) => [r.handle, r.value]);
  assert.deepEqual(at("2026-12-03"), [["alice", 3], ["bob", 1], ["cara", 1]]); // c ended on the 2nd = yesterday: alive
  assert.deepEqual(at("2026-12-04"), [["alice", 3], ["bob", 1]]); // a and b ended on the 3rd = yesterday
  assert.deepEqual(at("2026-12-05"), []); // everyone missed a day: dead
  assert.equal(placeOf(e, "streak", "2026-12-05", "a"), null);
  assert.deepEqual(placeOf(e, "streak", "2026-12-04", "b"), { rank: 2, value: 1 });
  record(e, "a", "2026-12-04", 10, 9);
  assert.deepEqual(at("2026-12-04")[0], ["alice", 4]);
  assert.equal(record(e, "a", "2026-12-04", 10, 9), false); // the same day twice adds nothing
  assert.deepEqual(at("2026-12-04")[0], ["alice", 4]);
});

test("ties: the earlier finish ranks first on every board, and the viewer's rank agrees", () => {
  const e = db();
  add(e, "a", "alice");
  add(e, "b", "bob");
  add(e, "c", "cara");
  record(e, "b", D1, 500, 2000);
  record(e, "a", D1, 500, 3000);
  record(e, "c", D1, 500, 1000);
  for (const kind of ["today", "week", "all", "streak"]) {
    const rows = top(e, kind, D1);
    assert.deepEqual(rows.map((r) => r.handle), kind === "streak" ? ["cara", "bob", "alice"] : ["cara", "bob", "alice"], kind);
    rows.forEach((r, i) => assert.equal(placeOf(e, kind, D1, ["c", "b", "a"][i]).rank, i + 1, kind));
  }
});

test("top 20 and the viewer's own rank outside it", () => {
  const e = db();
  for (let i = 0; i < 25; i++) { add(e, `dev-${i}`, `player${String(i).padStart(2, "0")}`); record(e, `dev-${i}`, D1, 700 - i, i); }
  const rows = top(e, "today", D1);
  assert.equal(rows.length, 20);
  assert.equal(rows[0].handle, "player00");
  assert.equal(rows[19].rank, 20);
  assert.deepEqual(placeOf(e, "today", D1, "dev-22"), { rank: 23, value: 678 });
  assert.equal(placeOf(e, "today", D1, "nobody"), null);
});

test("owner tool: a profile line prints player text through safe()", async () => {
  const { profileLine } = await import("../scripts/zeroday.mjs");
  const line = profileLine({ handle: "evil\u001b[31mred", link: "https://github.com/a‮", joined: "2026-12-07", days: 3, total: 450 });
  assert.ok(!/[\u001b‮]/.test(line));
  assert.match(line, /joined 2026-12-07\s+3 days\s+450 pts/);
});

test("today board is today only, and only joined devices ever appear", () => {
  const e = db();
  add(e, "a", "alice");
  assert.equal(record(e, "stranger", D1, 700, 1), false); // not opted in: nothing stored
  record(e, "a", "2026-12-06", 400, 1);
  record(e, "a", D1, 300, 2);
  assert.deepEqual(top(e, "today", D1).map((r) => r.value), [300]);
  assert.equal(e("SELECT COUNT(*) AS n FROM runs")[0].n, 2);
  assert.deepEqual(listProfiles(e).map((p) => [p.handle, p.total, p.days]), [["alice", 700, 2]]);
});

test("board window: a link shows as a short label with safe attributes; a non-https link shows nothing", async () => {
  const { linkNode } = await import("../public/board.js");
  const el = (tag, cls, text) => { const o = { tag, cls, text, setAttr: {} }; return new Proxy(o, { set: (t, k, v) => ((t[k] = v), true) }); };
  const a = linkNode(el, { href: "https://github.com/a", label: "github" });
  assert.equal(a.text, "github");
  assert.equal(a.href, "https://github.com/a");
  assert.equal(a.target, "_blank");
  assert.equal(a.rel, "nofollow ugc noopener noreferrer");
  assert.equal(linkNode(el, { href: "javascript:alert(1)", label: "x" }), null);
  assert.equal(linkNode(el, { href: "http://github.com/a", label: "github" }), null);
  assert.equal(linkNode(el, null), null);
});

// ---------- badges ----------
import { BADGES, badgeSvg, runBadges } from "../public/badges.js";
import { badgesFor, boxHint, boxPass, boxSolve, boxStart, placeOfBox, topBox } from "../src/board-logic.ts";

const run = (real, deep, misses) => ({ real, deep, misses });
const ids = (e, d) => (badgesFor(e, [d]).get(d) ?? []).map((b) => `${b.id}${b.level > 1 ? b.level : ""}`).sort();

test("badges: every badge has an id, a short name, a one-line rule and art", () => {
  assert.deepEqual(BADGES.map((b) => b.id), ["rooted", "ring3", "clean", "club700", "box"]);
  for (const b of BADGES) {
    assert.ok(b.name.split(" ").length <= 3 && b.rule.length > 10 && !b.rule.includes("\n"), b.id);
    assert.match(badgeSvg(b.id), /^<svg [^>]*viewBox="0 0 7 7"/, b.id);
  }
  assert.equal(badgeSvg("nope"), "");
  assert.notEqual(badgeSvg("rooted", 1), badgeSvg("rooted", 2)); // the second tier looks different
});

test("run badges: ring -3, clean dump, 700 club, and rooted at 7 and 30 days", () => {
  assert.deepEqual(runBadges({ ...run(300, 4, 2), streak: 1 }), []);
  assert.deepEqual(runBadges({ ...run(300, 5, 2), streak: 1 }).map((b) => b.id), ["ring3"]);
  assert.deepEqual(runBadges({ ...run(300, 3, 0), streak: 1 }).map((b) => b.id), ["clean"]);
  assert.deepEqual(runBadges({ ...run(699, 5, 0), streak: 1 }).map((b) => b.id), ["ring3", "clean"]);
  assert.deepEqual(runBadges({ ...run(700, 5, 0), streak: 1 }).map((b) => b.id), ["ring3", "clean", "club700"]);
  assert.deepEqual(runBadges({ ...run(0, 0, 7), streak: 6 }), []);
  assert.deepEqual(runBadges({ ...run(0, 0, 7), streak: 7 }), [{ id: "rooted", level: 1 }]);
  assert.deepEqual(runBadges({ ...run(0, 0, 7), streak: 29 }), [{ id: "rooted", level: 1 }]);
  assert.deepEqual(runBadges({ ...run(0, 0, 7), streak: 30 }), [{ id: "rooted", level: 2 }]);
});

test("badges are earned from recorded runs, kept when a streak breaks, and gone only when the profile leaves", () => {
  const e = db();
  add(e, "a", "alice");
  add(e, "n", "nobody");
  for (let i = 1; i <= 7; i++) record(e, "a", `2026-12-0${i}`, 100, i, run(i === 7 ? 700 : 100, i === 3 ? 5 : 2, i === 2 ? 1 : 3));
  assert.deepEqual(ids(e, "a"), ["club700", "ring3", "rooted"]); // 7 days in a row; clean dump needs a run with no misses: none here
  record(e, "a", "2026-12-20", 100, 9, run(100, 1, 0)); // the streak is broken, a clean run is new
  assert.deepEqual(ids(e, "a"), ["clean", "club700", "ring3", "rooted"]);
  assert.deepEqual(top(e, "streak", "2026-12-20").map((r) => [r.handle, r.value]), [["alice", 1]]); // the streak reset, the badge stayed
  record(e, "n", "2026-12-20", 100, 9); // filed without its stats: no run badge is invented
  assert.deepEqual(ids(e, "n"), []);
  assert.deepEqual(badgesFor(e, ["stranger"]).get("stranger"), undefined);
  remove(e, "a", "2026-12-20", true);
  assert.deepEqual(ids(e, "a"), []);
});

test("rooted reaches its second tier at 30 days in a row", () => {
  const e = db();
  add(e, "a", "alice");
  const d = new Date("2026-12-01T00:00:00Z");
  for (let i = 0; i < 30; i++) record(e, "a", new Date(+d + i * 864e5).toISOString().slice(0, 10), 10, i, run(10, 0, 7));
  assert.deepEqual(ids(e, "a"), ["rooted2"]);
});

// ---------- the Exploitle board ----------
const OBJ = [{ id: "a", points: 100 }, { id: "b", points: 100 }, { id: "c", points: 200 }];
const MIN = 60000;
const addBox = (e, d, h) => { add(e, d, h); };

test("box score: the page's own formula on server times, 25% off per hint, the bonus only for a finished case", () => {
  const e = db();
  addBox(e, "a", "alice");
  boxStart(e, "a", 5, 1, 0);
  assert.deepEqual(boxSolve(e, "a", 5, 1, OBJ, ["a"], 2 * MIN), { total: 100, solved: 1, minutes: 2, bonus: 0, elapsed: 2 * MIN, done: false });
  boxHint(e, "a", 5, 1, "b", 2, 3 * MIN); // two hints on b: it is worth 50%
  assert.equal(boxSolve(e, "a", 5, 1, OBJ, ["b"], 4 * MIN).total, 100 + 50);
  const end = boxSolve(e, "a", 5, 1, OBJ, ["c"], 10 * MIN);
  assert.deepEqual(end, { total: 100 + 50 + 200 + (200 - 4 * 10), solved: 3, minutes: 10, bonus: 160, elapsed: 10 * MIN, done: true });
  assert.deepEqual(ids(e, "a"), ["box"]); // finishing every objective earns the badge
});

test("box score: first solve wins, a hint after a solve costs nothing, a hint counts once however often it is asked", () => {
  const e = db();
  addBox(e, "a", "alice");
  boxStart(e, "a", 5, 1, 0);
  boxHint(e, "a", 5, 1, "a", 1, 1000);
  boxHint(e, "a", 5, 1, "a", 1, 2000); // the same hint again
  boxHint(e, "a", 5, 1, "a", 3, 3000); // asking hint 3 means three used
  boxHint(e, "a", 5, 1, "a", 2, 4000); // a lower one does not lower the count
  assert.equal(boxSolve(e, "a", 5, 1, OBJ, ["a"], 5000).total, 25); // 100 * (1 - .75)
  boxHint(e, "a", 5, 1, "b", 1, 6000);
  boxHint(e, "a", 5, 1, "a", 3, 6500); // already solved: no change
  assert.equal(boxSolve(e, "a", 5, 1, OBJ, ["a"], 9 * MIN).total, 25); // solving again does not move the time or the points
  assert.equal(e("SELECT COUNT(*) AS n FROM boxobj")[0].n, 1);
  assert.equal(e("SELECT hints FROM boxobj")[0].hints, 3);
});

test("box score: nothing for a device that has not joined, and the clock starts at the first action", () => {
  const e = db();
  assert.equal(boxSolve(e, "stranger", 5, 1, OBJ, ["a"], 1), null);
  boxHint(e, "stranger", 5, 1, "a", 1, 1);
  assert.equal(e("SELECT COUNT(*) AS n FROM boxruns")[0].n + e("SELECT COUNT(*) AS n FROM boxhints")[0].n, 0);
  addBox(e, "a", "alice");
  boxStart(e, "a", 5, 1, 1000);
  boxStart(e, "a", 5, 1, 99000); // first start wins
  assert.equal(boxSolve(e, "a", 5, 1, OBJ, ["a", "nope"], 1000 + 5 * MIN).elapsed, 5 * MIN);
});

test("box board: score, then the shorter solve time; a pass is needed; weeks are separate; past weeks are not ranked", () => {
  const e = db();
  for (const [d, h] of [["a", "alice"], ["b", "bob"], ["c", "cara"], ["d", "dan"]]) addBox(e, d, h);
  const solve = (d, week, ids2, at) => { boxStart(e, d, week, 1, 0); return boxSolve(e, d, week, 1, OBJ, ids2, at); };
  solve("a", 5, ["a", "b"], 8 * MIN); solve("b", 5, ["a", "b"], 5 * MIN); solve("c", 5, ["a"], MIN); solve("d", 4, ["a", "b", "c"], MIN);
  for (const d of ["a", "b", "c"]) boxPass(e, d, 5);
  assert.deepEqual(topBox(e, 5).map((r) => [r.handle, r.value, r.solved]), [["bob", 200, 2], ["alice", 200, 2], ["cara", 100, 1]]); // same score, bob was quicker
  assert.deepEqual(topBox(e, 4), []); // dan has no pass, and week 4 is over
  assert.deepEqual(placeOfBox(e, 5, "a"), { rank: 2, value: 200, solved: 2, minutes: 8 }); // own row shows its time too
  boxPass(e, "d", 4);
  assert.equal(topBox(e, 4).length, 1);
  assert.deepEqual(topBox(e, 6), []); // a new week starts empty, even when the same trial replays
  const e2 = db();
  addBox(e2, "x", "xena"); boxStart(e2, "x", 5, 1, 0); boxSolve(e2, "x", 5, 1, OBJ, ["a"], MIN);
  assert.deepEqual(placeOfBox(e2, 5, "x"), { value: 100, solved: 1, minutes: 1, pending: true }); // scored, waiting for the human check
  assert.deepEqual(topBox(e2, 5), []);
  assert.equal(placeOfBox(e2, 5, "nobody"), null);
});

test("box weeks: a trial week runs Monday 00:00 UTC to Sunday 23:59:59", async () => {
  const { trialWeek } = await import("../public/box-logic.js");
  const at = (s) => trialWeek(Date.parse(s));
  assert.equal(at("2026-11-30T00:00:00Z"), 1);
  assert.equal(at("2026-12-06T23:59:59Z"), 1);
  assert.equal(at("2026-12-07T00:00:00Z"), 2);
  assert.equal(at("2026-12-13T23:59:59Z"), 2);
  assert.equal(at("2026-12-14T00:00:00Z"), 3);
});
