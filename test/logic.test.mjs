import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { POINTS, grade, levenshtein, lockedGrade, matchAnswer, matchGuess, normalise, pointsFor, practiceTier, ringLabel, tierFor } from "../src/logic.ts";
import { BARS, HONEY, HONEY_POINTS, barChar, barOf, blipHz, memStops, packShareText, per7, deepestHit, keepRejected, memAt, nextRankText, ringChar, shareText, logText } from "../public/pure.js";
import { checkAcross, checkDay, checkPack } from "../scripts/check-day.mjs";

const fixture = JSON.parse(readFileSync(new URL("./fixture-day.json", import.meta.url), "utf8"));
const worms = fixture.prompts[0].answers;

test("normalise: case, spaces, punctuation, accents", () => {
  assert.equal(normalise("  Wanna-Cry! "), "wannacry");
  assert.equal(normalise("WANNA CRY"), "wannacry");
  assert.equal(normalise("Café_Worm"), "cafeworm");
  assert.equal(normalise("!!!"), "");
});

test("levenshtein", () => {
  assert.equal(levenshtein("kitten", "sitting"), 3);
  assert.equal(levenshtein("", "abc"), 3);
  assert.equal(levenshtein("same", "same"), 0);
});

test("matchAnswer: name, alias, punctuation", () => {
  assert.equal(matchAnswer("morris WORM", worms)?.name, "Morris worm");
  assert.equal(matchAnswer("Great-Worm", worms)?.name, "Morris worm");
  assert.equal(matchAnswer("wanna cry", worms)?.name, "WannaCry");
  assert.equal(matchAnswer("", worms), null);
});

test("matchAnswer: typo allowance is 0 under 5 chars, 1 at 5+, 2 at 9+", () => {
  assert.equal(matchAnswer("stuxnat", worms)?.name, "Stuxnet"); // 7 chars, 1 typo
  assert.equal(matchAnswer("stuxnaa", worms), null); // 2 typos at 7 chars
  assert.equal(matchAnswer("blastr", worms)?.name, "Blaster"); // 6 chars, 1 typo
  assert.equal(matchAnswer("moris", worms)?.name, "Morris worm"); // alias "morris", 5 chars, 1 typo
  const short = [{ name: "Ryuk", aliases: [], tier: 2 }];
  assert.equal(matchAnswer("ryuc", short), null); // 4 chars, no typos allowed
  const long = [{ name: "Conficker worm", aliases: [], tier: 1 }]; // 13 chars
  assert.equal(matchAnswer("confickerwurm", long)?.name, "Conficker worm"); // 1 typo
  assert.equal(matchAnswer("confikerwurm", long)?.name, "Conficker worm"); // 2 typos
  assert.equal(matchAnswer("confikerwurn!", long), null); // 3 typos
});

test("matchAnswer picks the closest fuzzy match", () => {
  const a = [
    { name: "Mirai", aliases: [], tier: 0 },
    { name: "Miraj7", aliases: [], tier: 2 },
  ];
  assert.equal(matchAnswer("Miraj7x", a)?.name, "Miraj7"); // distance 1 to Miraj7, 3 to Mirai
});

test("matchAnswer: a different number or first letter is not a typo", () => {
  const ports = [{ name: "79 finger", aliases: ["79", "finger"], tier: 5 }, { name: "22 ssh", aliases: ["22", "ssh"], tier: 0 }];
  assert.equal(matchAnswer("78 finger", ports), null);
  assert.equal(matchAnswer("23 ssh", ports), null);
  assert.equal(matchAnswer("22 shh", ports)?.name, "22 ssh"); // letter typo, same number
  const apt = [{ name: "OceanLotus", aliases: ["APT32"], tier: 5 }];
  assert.equal(matchAnswer("APT52", apt), null);
  assert.equal(matchAnswer("apt32", apt)?.name, "OceanLotus");
  const ssl = [{ name: "DROWN", aliases: [], tier: 2 }];
  assert.equal(matchAnswer("brown", ssl), null);
  assert.equal(matchAnswer("drown", ssl)?.name, "DROWN");
});

test("tierFor: deeper of prior and share until 100 counted answers, then share", () => {
  assert.equal(tierFor(0.9, 99, 3), 3);
  assert.equal(tierFor(0.005, 99, 0), 4);
  assert.equal(tierFor(0.9, 100, 3), 0);
});

test("tierFor: share thresholds are exclusive", () => {
  assert.equal(tierFor(0.21, 100, 2), 0);
  assert.equal(tierFor(0.2, 100, 2), 1);
  assert.equal(tierFor(0.09, 100, 2), 1);
  assert.equal(tierFor(0.08, 100, 2), 2);
  assert.equal(tierFor(0.04, 100, 2), 2);
  assert.equal(tierFor(0.03, 100, 2), 3);
  assert.equal(tierFor(0.02, 100, 2), 3);
  assert.equal(tierFor(0.01, 100, 2), 4);
  assert.equal(tierFor(0.001, 100, 2), 4);
});

test("tierFor: the gem is always tier 5", () => {
  assert.equal(tierFor(0.9, 1000, 5), 5);
  assert.equal(tierFor(0.9, 3, 5), 5);
});

test("ringLabel", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(ringLabel), ["user", "root", "ring 0", "ring -1", "ring -2", "ring -3"]);
});

test("shareText: five short lines (number, score, rings, bars, link); no answers, percentages or emoji", () => {
  assert.deepEqual(shareText(4, [null, null, 0, 0, null, null, null]).split("\n"),
    ["root@zd:~# ./bugillion 4", "20 \u00b7 user \u00b7 exit 5", "\u2715\u2715\u25cb\u25cb\u2715\u2715\u2715", "\u00b7\u00b7\u2581\u2581\u00b7\u00b7\u00b7", "https://zero.lookit.space/s/4-xx00xxx"]);
  const top = shareText(1, [5, 5, 5, 5, 5, 5, 5]);
  assert.deepEqual(top.split("\n").slice(1, 4), ["700 \u00b7 ring -3 \u00b7 exit 0", "\u25c9".repeat(7), "\u2588".repeat(7)]);
  assert.doesNotMatch(shareText(1, [0, 1, 2, 3, 4, 5, null]), /%|\d\.\d|\p{Extended_Pictographic}|Exploitle/u);
  assert.equal(new Set([0, 1, 2, 3, 4, 5, null, HONEY].map(ringChar)).size, 8); // every outcome has its own ring mark
  assert.equal(BARS.length, 6);
});

test("practiceTier: gem is 5, counted days use the final share, thin days keep the curated prior", () => {
  assert.equal(practiceTier(0, 0, 5), 5);
  assert.equal(practiceTier(900, 1000, 5), 5);
  assert.equal(practiceTier(900, 1000, 3), 0); // 90% of 1000: the share decides, so common
  assert.equal(practiceTier(5, 1000, 0), 4); // 0.5%: rare by share even though the prior said common
  assert.equal(practiceTier(5, 99, 2), 2); // under 100 counted: the prior, whatever the share says
  assert.equal(practiceTier(0, 0, 3), 3); // nothing counted: the prior, and no divide by zero
  assert.equal(practiceTier(99, 99, 1), 1);
  assert.equal(practiceTier(20, 100, 1), 1); // exactly 100 counted: share 0.2 is not above 0.2
});

// The real day files pass the same gate as scripts/check-day.mjs (skipped while data/days is empty).
const dir = new URL("../data/days/", import.meta.url);
const dayFiles = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")) : [];
for (const f of dayFiles) {
  test(`data/days/${f} passes check-day`, () => {
    assert.deepEqual(checkDay(JSON.parse(readFileSync(new URL(f, dir), "utf8")), f), []);
  });
}
test("data/days: no gaps, no prompt asked twice", { skip: dayFiles.length === 0 }, () => {
  assert.deepEqual(checkAcross(dayFiles.map((f) => JSON.parse(readFileSync(new URL(f, dir), "utf8")))), []);
});
test("checkDay catches the usual mistakes", () => {
  const ok = JSON.parse(readFileSync(new URL("./fixture-day.json", import.meta.url), "utf8"));
  // A pipeline day (strict rules) built from the fixture's first prompt, seven times over.
  const two = { day: "2026-12-04", number: 8, prompts: [1, 2, 3, 4, 5, 6, 7].map((i) => ({ ...structuredClone(ok.prompts[0]), id: `p${i}` })) };
  two.prompts[0].answers[1].tier = 5; // a second gem
  two.prompts[0].answers[2].source = "http://example.com"; // not https
  const bad = checkDay(two, "2026-12-04.json").join("\n");
  assert.match(bad, /2 gems/);
  assert.match(bad, /source must be one https link/);
  assert.match(bad, /at least 40/);
  assert.match(bad, /is unreachable/);
  assert.match(checkAcross([ok, { ...ok, day: "2099-01-01" }]).join("\n"), /gap before 2099-01-01/);
});

test("nextDiveText: hh:mm:ss to the next UTC midnight", async () => {
  const { nextDiveText } = await import("../public/pure.js");
  assert.equal(nextDiveText(Date.parse("2026-11-28T18:48:00Z")), "cron: next run in 05:12:00");
  assert.equal(nextDiveText(Date.parse("2026-11-28T23:59:59Z")), "cron: next run in 00:00:01");
  assert.equal(nextDiveText(Date.parse("2026-11-28T00:00:00Z")), "cron: next run in 24:00:00");
});

test("bookStats: streak counts consecutive days ending today; the rest is plain maths", async () => {
  const { bookStats } = await import("../public/pure.js");
  assert.deepEqual(bookStats({}, "2026-11-28"), { streak: 0, played: 0, avg: 0, best: 0, rank: "n00b" });
  const b = { "2026-11-26": 100, "2026-11-27": 301, "2026-11-28": 600 };
  assert.deepEqual(bookStats(b, "2026-11-28"), { streak: 3, played: 3, avg: 334, best: 600, rank: "n00b" });
  assert.equal(bookStats({ ...b, "2026-11-27": undefined }, "2026-11-28").streak, 1); // a gap ends the streak
  assert.equal(bookStats(b, "2026-11-30").streak, 0); // today not played yet
});

test("blipHz: climbs with each ring step and stays in range", () => {
  assert.ok(blipHz(1) < blipHz(2) && blipHz(4) < blipHz(5));
  assert.equal(blipHz(99), blipHz(5));
});

test("deepestHit and nextRankText: the player's best, and the distance to the next streak rank", () => {
  assert.deepEqual(deepestHit([1, 4, 2, 4, null]), { tier: 4, prompt: 2 });
  assert.equal(deepestHit([null, null]), null);
  assert.equal(nextRankText(3), "2 runs to script kiddie");
  assert.equal(nextRankText(4), "1 run to script kiddie");
  assert.equal(nextRankText(150), "");
});

test("blipOf and liveText: only ring -1 or deeper, fresh for 5 minutes", async () => {
  const { blipOf, liveText } = await import("../public/pure.js");
  assert.equal(blipOf(0, 4, 1000), null); // nobody yet
  assert.equal(blipOf(1000, 2, 9000), null); // ring 0 is not a blip
  assert.deepEqual(blipOf(1000, 4, 9500), { ago: 8, tier: 4 });
  assert.equal(liveText(null, 0, 0).text, "today's run is live");
  const last = { ago: 290, tier: 4 };
  assert.deepEqual(liveText(last, 0, 5000), { text: "someone just hit ring -2", blink: true });
  assert.deepEqual(liveText(last, 0, 10000), { text: "today's run is live", blink: false }); // 300 s since the hit
});

test("freeDay: one finished day per UTC day, stable within the day, rotating, none when empty", async () => {
  const { freeDay, nextRunText } = await import("../public/pure.js");
  const days = ["2026-11-29", "2026-11-27", "2026-11-28"];
  const at = (iso) => Date.parse(iso);
  assert.equal(freeDay([], at("2026-11-30T00:00:00Z")), null);
  assert.equal(freeDay(days, at("2026-11-30T00:00:01Z")), freeDay([...days].reverse(), at("2026-11-30T23:59:59Z")));
  const picks = new Set([0, 1, 2].map((i) => freeDay(days, at("2026-11-30T12:00:00Z") + i * 864e5)));
  assert.equal(picks.size, 3);
  assert.equal(nextRunText(at("2026-11-28T18:48:00Z"), "crypto · malware"), "next run 05:12:00 · crypto · malware");
  assert.equal(nextRunText(at("2026-11-28T18:48:00Z"), null), "next run 05:12:00");
});

test("checkDay: teaser is a short string without the day's own answers", { skip: !existsSync("data/days/2026-11-30.json") }, () => {
  const d = JSON.parse(readFileSync("data/days/2026-11-30.json", "utf8"));
  const say = (teaser) => checkDay({ ...d, teaser }, "2026-11-30.json").filter((m) => m.includes("teaser"));
  assert.deepEqual(say("breaches · old machines"), []);
  assert.equal(say("x".repeat(61)).length, 1);
  assert.equal(say(`breaches · ${d.prompts[0].answers[0].name}`).length, 1);
  assert.ok(say(`breaches · ${d.prompts[0].answers[0].aliases[0]}`).length > 0);
});

import { reminderIcs } from "../public/pure.js";
test("reminderIcs: next 00:00 UTC, daily, CRLF", () => {
  const ics = reminderIcs(Date.UTC(2026, 10, 29, 13, 5, 7), "abc");
  assert.ok(ics.includes("DTSTART:20261130T000000Z\r\n"));
  assert.ok(ics.includes("DTSTAMP:20261129T130507Z\r\n"));
  assert.ok(ics.includes("RRULE:FREQ=DAILY") && ics.includes("DURATION:PT10M") && ics.includes("UID:abc@"));
  assert.ok(!/[^\r]\n/.test(ics));
  assert.equal(reminderIcs(Date.UTC(2026, 10, 30, 0, 0, 0), "x").match(/DTSTART:(\S+)/)[1], "20261201T000000Z");
});

test("keepRejected: the newest three attempts, repeats collapse, blanks are ignored", () => {
  let r = keepRejected(undefined, " binance ");
  assert.deepEqual(r, ["binance"]);
  for (const g of ["two", "three", "four"]) r = keepRejected(r, g);
  assert.deepEqual(r, ["two", "three", "four"]);
  assert.deepEqual(keepRejected(r, "TWO"), ["three", "four", "TWO"]);
  assert.deepEqual(keepRejected(r, "   "), r);
});

test("honeypot: 5 points, tier 0 whatever it carries, its own bar mark, never the deepest hit", () => {
  assert.equal(pointsFor(HONEY), 5);
  assert.ok(HONEY_POINTS < Math.min(...POINTS));
  assert.deepEqual(grade({ honeypot: true }, 4), { tier: 0, ringLabel: "honeypot", points: 5, honeypot: true });
  assert.deepEqual(grade({}, 4), { tier: 4, ringLabel: "ring -2", points: 85 });
  assert.deepEqual(lockedGrade(0, 5), grade({ honeypot: true }, 3));
  assert.deepEqual(lockedGrade(0, 10), { tier: 0, ringLabel: "user", points: 10 }); // a stored score stands
  assert.deepEqual([{ miss: true }, null, { tier: 2 }, { tier: 0, honeypot: true }].map(barOf), [null, null, 2, HONEY]);
  assert.notEqual(barChar(HONEY), barChar(null));
  assert.ok(!BARS.includes(barChar(HONEY)));
  const [, score, rings, bars, url] = shareText(9, [HONEY, 3, null, HONEY, 0, 1, 2]).split("\n");
  assert.equal(score, `${5 + 60 + 5 + 10 + 25 + 40} \u00b7 user \u00b7 exit 1`);
  assert.equal(rings, "\u00a4\u25d5\u2715\u00a4\u25cb\u25d4\u25d1");
  assert.equal(bars, "\u00a4\u2585\u00b7\u00a4\u2581\u2582\u2583");
  assert.match(url, /\/s\/9-h3xh012$/);
  assert.deepEqual(deepestHit([HONEY, 1]), { tier: 1, prompt: 2 });
  assert.equal(deepestHit([HONEY, null]), null);
});

test("couldSay: the 3 most common answers in file order, never a honeypot", async () => {
  const { couldSay } = await import("../src/logic.ts");
  const a = (name, tier, honeypot) => ({ name, aliases: [], tier, blurb: `about ${name}`, source: "https://x.example", ...(honeypot && { honeypot }) });
  const list = [a("gem", 5), a("trap", 0, true), a("two", 2), a("first", 0), a("one", 1), a("second", 0)];
  assert.deepEqual(couldSay(list).map((x) => x.name), ["first", "second", "one"]);
  assert.deepEqual(couldSay(list)[0], { name: "first", blurb: "about first" });
  assert.equal(list[0].name, "gem"); // the file's list is not reordered
});

test("checkDay: plain is optional, short, and never names an answer of its prompt", { skip: !existsSync("data/days/2026-12-04.json") }, () => {
  const d = JSON.parse(readFileSync("data/days/2026-12-04.json", "utf8"));
  const run = (plain) => { const c = structuredClone(d); c.prompts[0].plain = plain; return checkDay(c, "2026-12-04.json").filter((m) => m.includes("plain")); };
  assert.deepEqual(run(undefined), []);
  assert.deepEqual(run("qqq zzz"), []);
  assert.equal(run("x".repeat(111)).length, 1);
  for (const bad of ["", " ", 7]) assert.equal(run(bad).length, 1, String(bad));
  const a = d.prompts[0].answers[0];
  assert.ok(run(`such as ${a.name.toUpperCase()}.`).length > 0);
  if (a.aliases[0]) assert.ok(run(`such as ${a.aliases[0]}`).length > 0);
});

test("checkDay: honeypot is a boolean, at most 1 per prompt, never at tier 3 or deeper, and does not make a ring reachable", { skip: !existsSync("data/days/2026-12-04.json") }, () => {
  const d = JSON.parse(readFileSync("data/days/2026-12-04.json", "utf8"));
  const run = (edit) => { const c = structuredClone(d); edit(c.prompts[0].answers); return checkDay(c, "2026-12-04.json").join("\n"); };
  // Clears the file's own marks, then returns answers that can all be marked and still leave one plain answer on every ring.
  const plain = (as) => { for (const a of as) delete a.honeypot; return [0, 1, 2, 3, 4].flatMap((t) => as.filter((a) => a.tier === t).slice(1)); };
  const shallow = (as) => plain(as).filter((a) => a.tier <= 2);
  assert.equal(run((as) => { shallow(as)[0].honeypot = true; }), "");
  assert.match(run((as) => { shallow(as).slice(0, 2).forEach((a) => (a.honeypot = true)); }), /2 honeypots, at most 1/);
  assert.match(run((as) => { plain(as)[0].honeypot = "yes"; }), /honeypot must be true or false/);
  assert.match(run((as) => { as.find((a) => a.tier === 5).honeypot = true; }), /tier-5 answer cannot be a honeypot/);
  for (const t of [3, 4]) assert.match(run((as) => { plain(as); as.find((a) => a.tier === t).honeypot = true; }), new RegExp(`tier-${t} answer cannot be a honeypot`));
  assert.match(run((as) => { as.filter((a) => a.tier === 4).forEach((a) => (a.honeypot = true)); }), /no tier-4 answer/);
});

test("results log: a short visible line; the blurb, honeypot note and map event are for screen readers only", () => {
  const r = { name: "Binance", ringLabel: "ring -1", blurb: "Hot wallet theft." };
  assert.deepEqual(logText(r), { line: "locked: Binance, ring -1.", more: "Hot wallet theft." });
  const h = logText({ ...r, honeypot: true }, "stack canary tripped.");
  assert.equal(h.line, "locked: Binance, ring -1.");
  assert.match(h.more, /everyone thinks of it.* Hot wallet theft\. stack canary tripped\./);
  assert.deepEqual(logText({ miss: true }), { line: "time. nothing locked.", more: "" });
  assert.deepEqual(logText({ miss: true, skip: true }, "segfault (core dumped)."), { line: "skipped. nothing locked.", more: "segfault (core dumped)." });
});

test("packs: totals scale to 7 prompts; the share text names the pack", () => {
  assert.equal(per7(700), 700);
  assert.equal(per7(1000, 10), 700);
  const tiers = [0, 1, 2, 3, 4, 5, null, "h", 0, 0];
  assert.deepEqual(memStops(Array(10).fill(5), 10).at(-1), { from: 630, to: 700 });
  assert.deepEqual(memStops([0, 1]), [{ from: 0, to: 10 }, { from: 10, to: 35 }]);
  const lines = packShareText("Classic Worms", tiers).split("\n");
  assert.equal(lines[0], "root@zd:~# ./bugillion --pack classic-worms");
  assert.match(lines[1], /^345 \u00b7 root \u00b7 exit \d+$/); // 345 of 1000 is 241 of 700
  assert.equal([...lines[2]].length, 10);
  assert.equal([...lines[3]].length, 10);
  assert.equal(lines[4], "https://zero.lookit.space");
});

const packDir = new URL("../data/packs/", import.meta.url);
const packFiles = existsSync(packDir) ? readdirSync(packDir).filter((f) => f.endsWith(".json")) : [];
if (!packFiles.length) test("data/packs files pass check-day", { skip: "no pack files" }, () => {});
for (const f of packFiles) {
  test(`data/packs/${f} passes check-day`, () => {
    assert.deepEqual(checkPack(JSON.parse(readFileSync(new URL(f, packDir), "utf8")), f), []);
  });
}

test("checkPack catches a wrong id and a wrong prompt count", () => {
  const bad = checkPack({ id: "other", name: "", prompts: [] }, "classic-worms.json").join("\n");
  assert.match(bad, /matching the file name/);
  assert.match(bad, /no name/);
  assert.match(bad, /exactly 10 prompts/);
});

// Generous autocorrect: exact vs correction, prefixes, short typos, per-word typos, guards.
test("matchGuess: exact vs correction, and the generous rules", () => {
  const A = (name, aliases = []) => ({ name, aliases, tier: 1, blurb: "", source: "" });
  const hit = (g, L) => { const m = matchGuess(g, L); return m && `${m.exact ? "=" : "~"}${m.answer.name}`; };
  const food = [A("Spaghetti"), A("Ramen"), A("Lo mein"), A("Pad thai"), A("Chai tea"), A("Chimpanzee"), A("Gorilla")];
  assert.equal(hit("Spaghetti", food), "=Spaghetti");
  assert.equal(hit("spagetti", food), "~Spaghetti");
  assert.equal(hit("ramn", food), "~Ramen"); // 4 chars, one letter short
  assert.equal(hit("ramx", food), null); // a substitution at 4 chars is not allowed
  assert.equal(hit("chimp", food), "~Chimpanzee"); // prefix
  assert.equal(hit("chim", food), "~Chimpanzee");
  assert.equal(hit("lo mien", food), "~Lo mein"); // swap inside a word
  assert.equal(hit("pad tai", food), "~Pad thai");
  assert.equal(hit("chai tee", food), "~Chai tea");
  assert.equal(hit("rm", food), null); // 1-3 chars: exact only
  assert.equal(hit("gor", food), null);
  const st = [A("Dustin Henderson"), A("Jim Hopper"), A("Eleven")];
  assert.equal(hit("dustn", st), "~Dustin Henderson"); // typo in a 5-char prefix
  assert.equal(hit("henderson", st), "~Dustin Henderson"); // from a word start
  assert.equal(hit("jim hoper", st), "~Jim Hopper"); // per-word typo
  assert.equal(hit("kim hopper", st), null); // first letter of a word
  const c = [A("Kerberoasting"), A("Cobalt Strike")];
  assert.equal(hit("kerberoast", c), "~Kerberoasting");
  assert.equal(hit("cobalt", c), "~Cobalt Strike");
});

test("matchGuess: ties, numbers and exact-wins", () => {
  const A = (name, aliases = []) => ({ name, aliases, tier: 1, blurb: "", source: "" });
  const hit = (g, L) => matchGuess(g, L)?.answer.name ?? null;
  assert.equal(hit("blake", [A("BLAKE2"), A("BLAKE3")]), null); // two answers: a miss
  assert.equal(hit("blak", [A("BLAKE"), A("BLAKE2")]), null); // a number-bearing answer still blocks the unique hit
  assert.equal(hit("blake", [A("BLAKE"), A("BLAKE2")]), "BLAKE"); // exact wins
  assert.equal(hit("sftp", [A("115 sftp")]), null); // number left out
  assert.equal(hit("22 sshh", [A("22 ssh")]), "22 ssh");
  assert.equal(hit("23 sshh", [A("22 ssh")]), null);
  assert.equal(hit("ssl", [A("SSH")]), null); // acronyms
  assert.equal(hit("sshd", [A("SSH"), A("SSL")]), null);
  assert.equal(hit("colne", [A("clone"), A("connect")]), "clone"); // a swap beats a prefix typo
});

test("matchGuess refuses ambiguous prefixes, whole-string ties and different identifiers", () => {
  const answers = (...names) => names.map((name) => ({ name, aliases: [], tier: 1, blurb: "", source: "" }));
  assert.equal(matchGuess("john", answers("John Smith", "John Connor")), null);
  assert.equal(matchGuess("john", answers("John Smith"))?.answer.name, "John Smith");
  assert.equal(matchGuess("stare", answers("state", "stale")), null);
  assert.equal(matchGuess("stare", answers("state"))?.answer.name, "state");
  assert.equal(matchGuess("APT28", answers("APT29")), null);
  assert.equal(matchGuess("APT28", answers("APT28", "APT29"))?.exact, true);
  assert.equal(matchGuess("CVE-2021-4422", answers("CVE-2021-44228")), null);
  assert.equal(matchGuess("APT٢٨x", answers("APT٢٩x")), null);
  assert.equal(matchGuess("SSH", answers("SSH", "SSL"))?.exact, true);
});

test("3-char swap and too-broad guesses", async () => {
  const { matchGuess, tooBroad } = await import("../src/logic.ts");
  const A = (name, aliases = []) => ({ name, aliases, tier: 0, blurb: "", source: "" });
  const xss = [A("XSS", ["cross-site scripting"]), A("SSH"), A("SSL")];
  assert.equal(matchGuess("xxs", xss)?.answer.name, "XSS");
  assert.equal(matchGuess("xxs", xss)?.exact, false);
  assert.equal(matchGuess("ssl", xss)?.answer.name, "SSL");
  const st = [A("RedLine Stealer", ["redline"]), A("Raccoon Stealer"), A("Lumma Stealer", ["lumma"]), A("Vidar")];
  assert.equal(matchGuess("stealer", st), null);
  assert.equal(tooBroad("stealer", st), true);
  assert.equal(tooBroad("vidar", st), false);
  assert.equal(tooBroad("zzzz", st), false);
});
