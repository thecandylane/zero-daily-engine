import { test } from "node:test";
import assert from "node:assert/strict";
import { cardPage, drawCard, parseCard, renderCard, STRIP } from "../src/card.ts";

test("card ids: strict shape, x is a miss, total and ring come from the tiers", () => {
  assert.deepEqual(parseCard("3-342x345"), { number: 3, tiers: [3, 4, 2, null, 3, 4, 5], total: 60 + 85 + 40 + 60 + 85 + 100, ring: "ring -1" });
  for (const bad of ["3-342x34", "3-342x3456", "3-342x346", "123456-3425345", "-3425345", "a-3425345", "3-342X345", "3-342x345/", ""]) assert.equal(parseCard(bad), null, bad);
});

test("card PNG: signature, 1200x630 IHDR, small, and it draws bars", async () => {
  const c = parseCard("3-342x345");
  const png = await renderCard(c);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const dv = new DataView(png.buffer, png.byteOffset);
  assert.equal(dv.getUint32(16), 1200);
  assert.equal(dv.getUint32(20), 630);
  assert.ok(png.length < 50_000, `${png.length} bytes`);
  const px = drawCard(c);
  assert.equal(px[599 * 1200 + 96 + 5], 5); // first bar (tier 3) uses ring colour 3 (palette 3+2)
  assert.equal(px[599 * 1200 + 96 + 3 * 148 + 5], 8); // the miss is a red stub
});

test("card page: og tags point at the same id; the card, the dare and one button to today's run, no redirect", () => {
  const html = cardPage("3-342x345", parseCard("3-342x345"));
  assert.match(html, /og:title" content="Bugillion #3 · 430\/700 · ring -1"/);
  assert.match(html, /og:image" content="https:\/\/zero\.lookit\.space\/og\/3-342x345\.png"/);
  assert.match(html, /summary_large_image/);
  assert.match(html, /<img src="\/og\/3-342x345\.png"[^>]* alt="[^"]*430 of 700[^"]*prompt 4 missed/);
  assert.match(html, /can you go deeper\?/);
  assert.deepEqual(html.match(/<a [^>]*>[^<]*<\/a>/g), ['<a href="/#bugillion">beat this run</a>']);
  assert.doesNotMatch(html, /http-equiv="refresh"|undefined/);
  assert.match(cardPage("3-5555555", parseCard("3-5555555")), />tie this run</);
});

test("card: h is a honeypot, worth 5, striped and unlike a miss", () => {
  assert.equal(parseCard("3-hh4xx345"), null); // still exactly seven
  const k = parseCard("3-h4xx345");
  assert.deepEqual([k.tiers[0], k.total], ["h", 5 + 85 + 60 + 85 + 100]);
  const px = drawCard(k);
  assert.equal(px[(600 - 16) * 1200 + 101], 1); // a white stripe
  assert.equal(px[(600 - 5) * 1200 + 101], 0); // the gap between stripes
});

test("card: the memory strip has a block where each answer left the cursor, misses under hits", () => {
  const row = (STRIP.y + 1) * 1200;
  const at = (points) => row + STRIP.x + Math.round((points / 700) * (STRIP.w - STRIP.block)) + 2;
  const px = drawCard(parseCard("3-5x3h0xx")); // stops: 100, 100 (miss), 160, 165 (honeypot), 175, ...
  assert.deepEqual([px[at(100)], px[at(175)], px[at(600)]], [5 + 2, 0 + 2, 0]);
  assert.equal(drawCard(parseCard("3-xxxxxxx"))[at(0)], 8);
  assert.ok(drawCard(parseCard("3-5555555")).subarray(190 * 1200, 218 * 1200).includes(1)); // the "stopped at" line
});
