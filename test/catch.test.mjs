import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  BANDS, CODE_RE, DEVICE_RE, MAX_SCORE, POINTS, STREAK_RANKS, bandFor, bucketOf, depthLine, newCode, normCode, percentile, pointsFor, streakRank, verifyStripe,
} from "../src/logic.ts";

test("points by tier: 10 25 40 60 85 100, max 700, misses and junk are 0", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(pointsFor), [10, 25, 40, 60, 85, 100]);
  assert.deepEqual(POINTS, [10, 25, 40, 60, 85, 100]);
  assert.equal(MAX_SCORE, 7 * 100);
  for (const bad of [-1, 6, 2.5, null, undefined, NaN, "3"]) assert.equal(pointsFor(bad), 0);
});

test("bands: the edges of 0-150 user, 151-250 root, 251-350 ring 0, 351-449 ring -1, 450-599 ring -2, 600+ ring -3", () => {
  const at = (n) => bandFor(n).name;
  assert.deepEqual([0, 150, 151, 250, 251, 350, 351, 449, 450, 599, 600, 700].map(at),
    ["user", "user", "root", "root", "ring 0", "ring 0", "ring -1", "ring -1", "ring -2", "ring -2", "ring -3", "ring -3"]);
  assert.equal(bandFor(700).tag, "one in a bugillion.");
  assert.equal(BANDS.length, 6);
  for (const b of BANDS) assert.ok(b.tag.length > 0);
});

test("depth line is the score times ten", () => {
  assert.equal(depthLine(234), "escalated 0x924 below userland");
  assert.equal(depthLine(700), "escalated 0x1B58 below userland");
  assert.equal(depthLine(0), "still in userland");
});

test("streak ranks by days", () => {
  const at = (n) => streakRank(n);
  assert.deepEqual([0, 1, 4, 5, 13, 14, 29, 30, 44, 45, 59, 60, 74, 75, 99, 100, 149, 150, 999].map(at),
    ["n00b", "n00b", "n00b", "script kiddie", "script kiddie", "pentester", "pentester", "red teamer", "red teamer", "APT", "APT",
      "nation-state", "nation-state", "fossil", "fossil", "0day broker", "0day broker", "ring -3", "ring -3"]);
  assert.equal(STREAK_RANKS.length, 9);
});

test("buckets and percentile: tens of points, 700 shares the last bucket, sum below mine over done", () => {
  assert.equal(bucketOf(0), 0);
  assert.equal(bucketOf(9), 0);
  assert.equal(bucketOf(10), 1);
  assert.equal(bucketOf(695), 69);
  assert.equal(bucketOf(700), 70);
  const hist = Array(71).fill(0);
  hist[5] = 2; // two players scored 50-59
  hist[20] = 5; // five scored 200-209
  hist[30] = 3; // three scored 300-309
  const done = 10;
  assert.equal(percentile(hist, 205, done), 20); // only the 50s are below: 2/10
  assert.equal(percentile(hist, 305, done), 70); // 2 + 5 below: 7/10
  assert.equal(percentile(hist, 55, done), 0); // nobody below
  assert.equal(percentile(hist, 700, done), 100); // everybody below the top bucket
  assert.equal(percentile(hist, 305, 0), 0); // nobody done: no divide by zero
  assert.equal(percentile(hist, 307, 7), Math.floor((100 * 7) / 7)); // whole percent, rounded down
  assert.equal(percentile([1, 1, 1], 25, 3), 66); // 2 of 3 below, 66.6 rounds down
});

// ---- Stripe signature (a fake secret written here; the HMAC is computed with node:crypto, not with the code under test) ----
const SECRET = "whsec_test_fake_secret_for_unit_tests";
const sign = (payload, t, secret = SECRET) => createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex");
const BODY = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_abc12345", payment_status: "paid" } } });

test("verifyStripe: a good signature passes", async () => {
  const t = 1_800_000_000;
  assert.equal(await verifyStripe(BODY, `t=${t},v1=${sign(BODY, t)}`, SECRET, t + 5), true);
});

test("verifyStripe: bad secret, tampered body, malformed or missing parts fail", async () => {
  const t = 1_800_000_000;
  assert.equal(await verifyStripe(BODY, `t=${t},v1=${sign(BODY, t, "whsec_other")}`, SECRET, t), false);
  assert.equal(await verifyStripe(BODY + " ", `t=${t},v1=${sign(BODY, t)}`, SECRET, t), false);
  assert.equal(await verifyStripe(BODY, `t=${t + 1},v1=${sign(BODY, t)}`, SECRET, t), false); // t is part of the signed text
  assert.equal(await verifyStripe(BODY, `t=${t},v1=zz`, SECRET, t), false);
  assert.equal(await verifyStripe(BODY, `t=${t}`, SECRET, t), false);
  assert.equal(await verifyStripe(BODY, `v1=${sign(BODY, t)}`, SECRET, t), false);
  assert.equal(await verifyStripe(BODY, "", SECRET, t), false);
  assert.equal(await verifyStripe(BODY, `t=${t},v1=${sign(BODY, t)}`, "", t), false);
  assert.equal(await verifyStripe(BODY, `t=${t},v0=${sign(BODY, t)}`, SECRET, t), false); // v0 (sandbox) is never valid
});

test("verifyStripe: a stale or future timestamp fails even with a valid signature (300 s)", async () => {
  const t = 1_800_000_000;
  const h = `t=${t},v1=${sign(BODY, t)}`;
  assert.equal(await verifyStripe(BODY, h, SECRET, t + 300), true);
  assert.equal(await verifyStripe(BODY, h, SECRET, t + 301), false);
  assert.equal(await verifyStripe(BODY, h, SECRET, t - 300), true);
  assert.equal(await verifyStripe(BODY, h, SECRET, t - 301), false);
});

test("verifyStripe: several v1 values, any one may match (a rolled secret)", async () => {
  const t = 1_800_000_000;
  const old = sign(BODY, t, "whsec_old_secret");
  const cur = sign(BODY, t);
  assert.equal(await verifyStripe(BODY, `t=${t},v1=${old},v1=${cur}`, SECRET, t), true);
  assert.equal(await verifyStripe(BODY, `t=${t},v1=${cur},v1=${old}`, SECRET, t), true);
  assert.equal(await verifyStripe(BODY, `t=${t},v1=${old},v1=${old}`, SECRET, t), false);
  assert.equal(await verifyStripe(BODY, `t=${t},v0=${old},v1=${cur}`, SECRET, t), true); // other schemes are ignored, not fatal
});

test("restore codes: 10 characters from the 31-symbol alphabet (no I L O 0 1), random, forgiving to type", () => {
  const seen = new Set();
  for (let i = 0; i < 500; i++) {
    const c = newCode();
    assert.match(c, CODE_RE);
    assert.doesNotMatch(c, /[ILO01]/);
    seen.add(c);
  }
  assert.ok(seen.size > 495);
  assert.equal(normCode(" abcde-fghjk "), "ABCDEFGHJK");
  assert.match(normCode("k7m2 p9q4-rt"), /^[A-Z0-9]+$/);
  assert.doesNotMatch("ABCDEFGHJ1", CODE_RE);
  assert.doesNotMatch("ABCDEFGHJ", CODE_RE);
});

test("device ids: a UUID is allowed in Stripe's client_reference_id (letters, digits, dash, underscore)", () => {
  assert.match("3f2b8c1e-9a47-4d6e-b2a0-5c1d7e8f9a10", DEVICE_RE);
  assert.match("12345678901234567890", DEVICE_RE); // the page's non-UUID fallback
  assert.doesNotMatch("short", DEVICE_RE);
  assert.doesNotMatch("has space in it 123", DEVICE_RE);
  assert.doesNotMatch("a".repeat(65), DEVICE_RE);
});

import { gateOn, siteverifyBody, TOKEN_OK } from "../src/logic.ts";

test("turnstile gate is on only with both the site key and the secret", () => {
  assert.equal(gateOn("k", "s"), true);
  for (const [a, b] of [[undefined, "s"], ["k", undefined], ["", "s"], ["k", ""], [undefined, undefined]]) assert.equal(gateOn(a, b), false);
});

test("siteverify body carries secret, response and the IP only when known; tokens max 2048 chars", () => {
  assert.deepEqual(JSON.parse(siteverifyBody("s", "tok", "1.2.3.4")), { secret: "s", response: "tok", remoteip: "1.2.3.4" });
  assert.deepEqual(JSON.parse(siteverifyBody("s", "tok", null)), { secret: "s", response: "tok" });
  assert.equal(TOKEN_OK("a".repeat(2048)), true);
  for (const bad of ["", "a".repeat(2049), 5, null, undefined]) assert.equal(TOKEN_OK(bad), false);
});

// ---- gift unlock, tip, gear ----
import { paidKind, httpsOnly } from "../src/logic.ts";
import { gearView, GEAR, GEAR_DISCLOSURE, HIRE_URL } from "../public/pure.js";
test("paidKind: gift link grants a gift, unlock link an unlock, others nothing", () => {
  const ids = { unlock: "plink_u", gift: "plink_g" };
  assert.equal(paidKind({ payment_link: "plink_g" }, ids), "gift");
  assert.equal(paidKind({ payment_link: "plink_u" }, ids), "unlock");
  assert.equal(paidKind({ payment_link: "plink_x" }, ids), null);
  assert.equal(paidKind({ payment_link: "plink_x" }, {}), "unlock"); // unset ids: as before
  assert.equal(paidKind({ payment_link: "plink_g" }, { unlock: "plink_u" }), null); // gift id unset: never a gift
});
test("httpsOnly: https links only", () => {
  assert.equal(httpsOnly("https://a.b"), "https://a.b");
  assert.equal(httpsOnly("http://a.b"), null);
  assert.equal(httpsOnly(undefined), null);
});
test("gearView: hidden when empty, disclosure first and affiliate marked otherwise", () => {
  assert.equal(GEAR.length, 0);
  assert.equal(gearView(), null);
  const v = gearView([{ name: "Key", why: "w", url: "https://x.y", kind: "affiliate" }, { name: "Cable", why: "w", url: "https://x.z", kind: "plain" }, { name: "bad", why: "w", url: "http://no", kind: "plain" }]);
  assert.equal(v.disclosure, GEAR_DISCLOSURE);
  assert.deepEqual(v.items.map((i) => i.label), ["Key (affiliate)", "Cable"]);
  assert.equal(v.items[0].rel, "sponsored noopener");
});
test("HIRE_URL is the booking link", () => assert.match(HIRE_URL, /^https:\/\/calendly\.com\//));
