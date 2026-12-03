import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handle, join, leave, newRoom, standings, tick, viewFor, wakeAt } from "../src/room-logic.ts";
import { DROP_GRACE_MS, FUSE_BONUS_MS, FUSE_MAX_MS, FUSE_MIN_MS, PANIC_REVEAL_MS } from "../src/panic-logic.ts";
import { lanShare } from "../public/pure.js";

// The fixture day with one tier-4, one tier-3 and one honeypot answer named, so every rule has an answer to hit.
const base = JSON.parse(readFileSync("test/fixture-day.json", "utf8"));
const answer = (name, tier, extra) => ({ name, aliases: [], tier, blurb: "b", source: "https://example.org/", ...extra });
const answers = [answer("Alpha", 0), answer("Bravo", 1), answer("Charlie", 3), answer("Delta", 4), answer("Echo", 5), answer("Foxtrot", 4, { honeypot: true })];
const day = { ...base, day: "2026-11-20", number: 3, prompts: Array.from({ length: 7 }, (_, i) => ({ id: `p${i + 1}`, text: `Name a letter, round ${i + 1}`, answers })) };
const days = { [day.day]: day, "2026-11-29": { ...day, day: "2026-11-29" } };
const R = 0.123456; // a distinctive fuse, easy to search for
const FUSE = FUSE_MIN_MS + Math.floor(R * (FUSE_MAX_MS - FUSE_MIN_MS + 1));
const env = (now, rand = () => R) => ({ now, days, today: "2026-11-29", pick: () => 0, rand });
const host = { host: true };
const as = (p) => ({ host: false, id: p.id });

function room(nicks = ["Ann", "Bob", "Cy"], now = 1000) {
  const s = newRoom("host-device-1", 0);
  const ps = nicks.map((n) => join(s, "device-" + n.padEnd(5, "x"), n));
  assert.equal(handle(s, host, { t: "start", day: "random", mode: "panic" }, env(now)), null);
  return [s, ...ps];
}
const say = (s, p, guess, now) => handle(s, as(p), { t: "answer", guess }, env(now));
const fire = (s, now = s.round.fuse) => tick(s, day, now, () => R);

test("panic: the host picks the mode; the first to join holds the token and the fuse is 10 to 30 s", () => {
  const s0 = newRoom("host-device-1", 0);
  join(s0, "device-aaaa1", "Ann");
  assert.equal(handle(s0, host, { t: "start", mode: "chaos" }, env(1)), "unknown mode");
  assert.equal(s0.phase, "lobby");
  for (const [rand, ms] of [[0, FUSE_MIN_MS], [0.9999999, FUSE_MAX_MS]]) {
    const s = structuredClone(s0);
    handle(s, host, { t: "start", mode: "panic" }, env(500, () => rand));
    assert.equal(s.round.fuse, 500 + ms);
    assert.equal(wakeAt(s), s.round.fuse);
  }
  const [s, ann] = room();
  assert.equal(s.round.holder, ann.id);
  assert.equal(s.round.fuse, 1000 + FUSE);
});

test("panic: only the holder; a new answer scores and passes in join order; invalid and repeated are denied", () => {
  const [s, ann, bob, cy] = room();
  assert.equal(say(s, bob, "Alpha", 2000), "not your turn");
  assert.equal(say(s, ann, "nothing like it", 2000), "permission denied");
  assert.equal(say(s, ann, "x".repeat(101), 2000), "permission denied");
  assert.equal(s.round.holder, ann.id);
  assert.equal(say(s, ann, "alpha", 2100), null);
  assert.deepEqual([ann.score, s.round.holder], [10, bob.id]);
  assert.equal(say(s, bob, "ALPHA", 2200), "permission denied"); // used this round
  assert.equal(say(s, bob, "Charlie", 2300), null);
  assert.equal(say(s, cy, "Bravo", 2400), null);
  assert.equal(s.round.holder, ann.id); // wraps around
  assert.deepEqual(s.players.map((p) => p.score), [10, 60, 25]);
  assert.equal(handle(s, host, { t: "next" }, env(2500)), "nothing to advance");
});

test("panic: a short non-exact guess fails and a correction scores and passes immediately", () => {
  const [s, ann, bob] = room();
  assert.equal(say(s, ann, "alp", 2000), "permission denied");
  assert.equal(s.round.holder, ann.id);
  assert.equal(say(s, ann, "alpa", 2100), null);
  assert.deepEqual([ann.score, s.round.holder], [10, bob.id]);
});

test("panic: tier 4 and 5 answers add 3 s to the fuse; shallower ones and honeypots add nothing", () => {
  const [s, ann, bob, cy] = room();
  const f = s.round.fuse;
  say(s, ann, "Charlie", 2000);
  say(s, bob, "Foxtrot", 2000);
  assert.equal(s.round.fuse, f);
  assert.equal(bob.score, 5);
  say(s, cy, "Delta", 2000);
  assert.equal(s.round.fuse, f + FUSE_BONUS_MS);
  say(s, ann, "Echo", 2000);
  assert.equal(s.round.fuse, f + 2 * FUSE_BONUS_MS);
});

test("panic: the watchdog fires on the holder, the reveal runs, the next round starts after them", () => {
  const [s, ann, bob, cy] = room();
  say(s, ann, "Alpha", 2000);
  const f = s.round.fuse;
  assert.equal(say(s, bob, "Bravo", f), "kernel panic"); // too late, even before the alarm has run
  assert.equal(tick(s, day, f - 1), false);
  assert.equal(fire(s, f), true);
  assert.deepEqual([s.phase, s.round.out, bob.panics, ann.panics], ["reveal", { id: bob.id, nick: "Bob" }, 1, 0]);
  assert.equal(wakeAt(s), f + PANIC_REVEAL_MS);
  assert.equal(say(s, bob, "Bravo", f + 1), "the round is over");
  const v = viewFor(s, host, env(f));
  assert.deepEqual(v.round.used.map((h) => [h.nick, h.name, h.ring, h.points]), [["Ann", "Alpha", "user", 10]]);
  assert.equal(v.deadline, f + PANIC_REVEAL_MS);
  assert.equal(tick(s, day, f + PANIC_REVEAL_MS - 1), false);
  assert.equal(fire(s, f + PANIC_REVEAL_MS), true);
  assert.deepEqual([s.phase, s.idx, s.round.holder, s.round.used.length], ["prompt", 1, cy.id, 0]);
  assert.equal(say(s, cy, "Alpha", s.round.fuse - 1), null); // used last round, new again now
});

test("panic: the token skips players who are away, and moves on from a kicked one", () => {
  const [s, ann, bob, cy] = room();
  bob.connected = false;
  say(s, ann, "Alpha", 2000);
  assert.equal(s.round.holder, cy.id);
  cy.connected = false;
  const f = s.round.fuse;
  assert.equal(handle(s, host, { t: "kick", id: cy.id }, env(3000)), null);
  assert.deepEqual([s.round.holder, s.round.fuse], [ann.id, f]);
  say(s, ann, "Bravo", 3100); // nobody else is here: it comes back
  assert.equal(s.round.holder, ann.id);
  handle(s, host, { t: "kick", id: ann.id }, env(3200));
  assert.equal(s.round.holder, bob.id); // only an absent player left
  handle(s, host, { t: "kick", id: bob.id }, env(3300));
  assert.equal(s.phase, "done");
  assert.equal(wakeAt(s), Infinity);
});

test("panic: a holder who drops loses the token after the grace period, unless they come back; only the fuse panics", () => {
  const [s, ann, bob] = room();
  leave(s, bob, 1500); // not the holder: no timer
  assert.equal(wakeAt(s), s.round.fuse);
  bob.connected = true;
  leave(s, ann, 2000);
  assert.equal(wakeAt(s), 2000 + DROP_GRACE_MS);
  assert.equal(tick(s, day, 2000 + DROP_GRACE_MS - 1), false);
  const back = structuredClone(s);
  back.players[0].connected = true;
  assert.equal(tick(back, day, 2000 + DROP_GRACE_MS), true);
  assert.deepEqual([back.round.holder, wakeAt(back)], [ann.id, back.round.fuse]);
  assert.equal(tick(s, day, 2000 + DROP_GRACE_MS), true);
  assert.deepEqual([s.round.holder, ann.panics, wakeAt(s)], [bob.id, 0, s.round.fuse]);
  fire(s);
  assert.deepEqual([ann.panics, bob.panics], [0, 1]);
});

test("panic: with nobody else connected a dropped holder keeps the token and takes the panic", () => {
  const [s, ann, bob, cy] = room();
  for (const p of [bob, cy, ann]) leave(s, p, 2000);
  assert.equal(tick(s, day, 2000 + DROP_GRACE_MS), true);
  assert.deepEqual([s.round.holder, wakeAt(s)], [ann.id, s.round.fuse]);
  fire(s);
  assert.equal(ann.panics, 1);
});

test("a room whose day file is gone ends instead of looping its alarm", () => {
  for (const mode of ["classic", "panic"]) {
    const s = newRoom("host-device-1", 0);
    join(s, "device-aaaa1", "Ann");
    handle(s, host, { t: "start", mode }, env(1000));
    assert.equal(tick(s, undefined, wakeAt(s)), true);
    assert.deepEqual([s.phase, wakeAt(s), tick(s, undefined, 9e9)], ["done", Infinity, false]);
  }
});

test("a honeypot reaches no ring in either mode", () => {
  const [s, ann] = room();
  say(s, ann, "Foxtrot", 2000);
  assert.deepEqual([ann.score, ann.deep], [5, -1]);
  const c = newRoom("host-device-1", 0);
  const p = join(c, "device-aaaa1", "Ann");
  handle(c, host, { t: "start", mode: "classic" }, env(1000));
  handle(c, as(p), { t: "answer", guess: "Foxtrot" }, env(1100));
  tick(c, day, wakeAt(c));
  assert.deepEqual([p.score, p.deep], [5, -1]);
});

test("panic: seven rounds to the end; standings are points, then fewer panics, then join order", () => {
  const [s] = room();
  for (let i = 0; i < day.prompts.length; i++) {
    assert.equal(s.idx, i);
    fire(s);
    fire(s, s.deadline);
  }
  assert.equal(s.phase, "done");
  assert.deepEqual(s.players.map((p) => p.panics), [3, 2, 2]); // the token starts one further each round
  const v = viewFor(s, host, env(1));
  assert.deepEqual(v.standings.map((p) => [p.nick, p.panics]), [["Bob", 2], ["Cy", 2], ["Ann", 3]]);
  const P = (id, score, panics, deep, n) => ({ id, score, panics, deep, n });
  assert.deepEqual(standings([P("a", 50, 2, 5, 0), P("b", 50, 0, 1, 1), P("c", 90, 3, 0, 2), P("d", 50, 0, 4, 3)], "panic").map((p) => p.id), ["c", "b", "d", "a"]);
  assert.equal(lanShare(3, 1, 12, "panic"), "LAN party · panic · Bugillion #3 · 1st of 12");
  assert.equal(lanShare(3, 1, 12, "classic"), "LAN party · Bugillion #3 · 1st of 12");
});

test("panic: the fuse is never in any viewFor output", () => {
  const [s, ann, bob, cy] = room();
  const seen = new Set();
  const check = (now) => {
    for (const who of [host, as(ann), as(bob), as(cy)]) {
      const v = viewFor(s, who, env(now));
      const secrets = [s.round.fuse, s.round.fuse - now, s.round.fuse - 1000, FUSE, Math.ceil((s.round.fuse - now) / 1000)];
      const walk = (x, path) => {
        if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) { assert.doesNotMatch(k, /fuse|turn/i, path); walk(y, `${path}.${k}`); }
        // Small numbers (scores, counts) can match "seconds left" by chance, so that one is checked on the timing fields only.
        else if (typeof x === "number" && path !== ".now") assert.ok(!secrets.slice(0, 4).includes(x), `${path} = ${x}`);
      };
      walk(v, "");
      if (s.phase === "prompt") {
        assert.deepEqual(Object.keys(v.round).sort(), ["accepted", "holder", "watchdog"]);
        assert.equal(v.round.watchdog, "armed");
        assert.equal(v.deadline, 0);
        assert.deepEqual(v.rows, []);
        assert.ok(!JSON.stringify({ ...v, you: undefined }).includes("Delta"), "no answers on screen during a round");
      }
      seen.add(s.phase);
    }
  };
  check(1500);
  say(s, ann, "Delta", 2000);
  check(2500);
  assert.equal(viewFor(s, as(ann), env(2500)).you.hit.name, "Delta"); // your own accepted answer only
  assert.equal(viewFor(s, as(bob), env(2500)).you.hit, null);
  fire(s);
  check(s.round.fuse + 5);
  assert.deepEqual([...seen], ["prompt", "reveal"]);
});

test("classic is still the default and unchanged by the mode field", () => {
  const s = newRoom("host-device-1", 0);
  join(s, "device-aaaa1", "Ann");
  handle(s, host, { t: "start" }, env(1000));
  const v = viewFor(s, host, env(2000));
  assert.deepEqual([v.mode, v.round, v.deadline, wakeAt(s)], ["classic", null, 26000, 26000]);
  assert.equal("panics" in v.players[0], false);
});
