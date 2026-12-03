import { test } from "node:test";
import assert from "node:assert/strict";
import { bandTop, bounceStep, bugAt, bugGone, bugStep, covered, readCount, scoreText, spawnBug, fadeAlpha, gridPx, gridSize, gridWalk, turnDir, walkPos, wallpaperOn } from "../public/pure.js";

// A small seeded generator, so a failure repeats.
const seeded = (s) => () => ((s = (s * 48271) % 2147483647) / 2147483647);

test("grid size and line positions match the 32 px CSS grid", () => {
  assert.deepEqual(gridSize(390, 816), { cols: 12, rows: 25 });
  assert.deepEqual(gridSize(0, 0), { cols: 0, rows: 0 });
  assert.equal(gridPx(0), 31.5);
  assert.deepEqual(walkPos({ x: 1, y: 2, dir: 2, t: 0.5 }), [47.5, 95.5]);
});

test("walkers stay on the lines, inside the grid, turning only at crossings", () => {
  const rnd = seeded(7);
  let w = { x: 0, y: 0, dir: 0, t: 0 };
  for (let i = 0; i < 5000; i++) {
    const n = gridWalk(w, 7, 6, 4, rnd, 0.4);
    assert.ok(n.x >= 0 && n.x < 6 && n.y >= 0 && n.y < 4, JSON.stringify(n));
    const [a, b] = walkPos(w), [c, d] = walkPos(n);
    assert.ok(Math.abs(a - c) + Math.abs(b - d) <= 7 + 1e-6);
    assert.ok([c, d].some((v) => Number.isInteger((v - 31.5) / 32)), "off the lines");
    w = n;
  }
});

test("turnDir: straight, forced turn at an edge, reverse only in a dead end", () => {
  assert.equal(turnDir({ x: 2, y: 2, dir: 0 }, 5, 5, () => 0.9, 0.3), 0);
  assert.equal(turnDir({ x: 4, y: 0, dir: 0 }, 5, 5, () => 0.9, 0.3), 1);
  assert.equal(turnDir({ x: 4, y: 0, dir: 0 }, 5, 1, () => 0.9, 0.3), 2);
});

test("covered: only a rect over the whole desktop counts", () => {
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom });
  assert.equal(covered([rect(0, 0, 390, 816)], 390, 816), true);
  assert.equal(covered([rect(100, 16, 740, 600)], 1440, 872), false);
  assert.equal(covered([rect(0, 0, 0, 0)], 390, 816), false); // a hidden window
  assert.equal(covered([], 390, 816), false);
});

test("wallpaper setting: stored choice wins, reduced motion defaults to off", () => {
  assert.equal(wallpaperOn(null, false), true);
  assert.equal(wallpaperOn(null, true), false);
  assert.equal(wallpaperOn("1", true), true);
  assert.equal(wallpaperOn("0", false), false);
});

test("memory byte fade: invisible at both ends, peak in the middle", () => {
  assert.equal(fadeAlpha(0, 4, 0.16), 0);
  assert.equal(fadeAlpha(2, 4, 0.16), 0.16);
  assert.equal(fadeAlpha(4.2, 4, 0.16), 0);
});

test("scanline band rolls from above the screen to below it, then wraps", () => {
  assert.equal(bandTop(0, 800, 100, 10), -100);
  assert.equal(bandTop(5, 800, 100, 10), 350);
  assert.equal(bandTop(10, 800, 100, 10), -100);
});

test("bugs walk in from off screen, stay on the grid while exploring, pause, then leave", () => {
  for (let seed = 1; seed <= 200; seed++) {
    const rnd = seeded(seed * 991), cols = 12, rows = 9;
    let b = spawnBug(cols, rows, rnd), entered = false, steps = 0;
    assert.ok(b.x < -1 || b.y < -1 || b.x >= cols || b.y >= rows, "starts outside");
    while (!bugGone(b, cols, rows)) {
      b = bugStep(b, 0.1, cols, rows, rnd);
      const inside = b.x >= 0 && b.y >= 0 && b.x < cols && b.y < rows;
      if (entered && b.left > 0) assert.ok(inside, `seed ${seed}: ${JSON.stringify(b)}`);
      entered ||= inside;
      assert.ok(++steps < 2000, `seed ${seed} never left`);
    }
    assert.ok(entered, `seed ${seed} never came in`);
  }
  const resting = { x: 1, y: 1, dir: 0, t: 0.5, pause: 1, left: 3 };
  assert.deepEqual(bugStep(resting, 0.4, 5, 5, () => 0), { ...resting, pause: 0.6 });
});

test("squash hit test", () => {
  const list = [{ x: 0, y: 0, dir: 0, t: 0 }, { x: 3, y: 3, dir: 0, t: 0 }];
  assert.equal(bugAt(list, 130, 125), 1);
  assert.equal(bugAt(list, 70, 70), -1);
});

test("counters: junk reads as 0, zero counters are hidden", () => {
  for (const s of [null, undefined, "", "-3", "1.5", "NaN", "1e9"]) assert.equal(readCount(s), 0, String(s));
  assert.equal(readCount("12"), 12);
  assert.equal(scoreText(0, 0), "");
  assert.equal(scoreText(12, 0), "bugs squashed: 12");
  assert.equal(scoreText(12, 1), "bugs squashed: 12 \u00b7 corners: 1");
  assert.equal(scoreText(0, 1), "corners: 1");
});

test("bounce: reflects off one edge without a corner", () => {
  const m = bounceStep({ x: 99, y: 40, vx: 60, vy: 30 }, 0.1, 100, 80);
  assert.deepEqual([m.x, m.vx, m.vy, m.hit, m.corner], [100, -60, 30, true, false]);
  assert.equal(bounceStep({ x: 50, y: 40, vx: 60, vy: 30 }, 0.1, 100, 80).hit, false);
});

test("corner: exact and within tolerance count once; just outside does not", () => {
  const exact = bounceStep({ x: 1, y: 1, vx: -60, vy: -60 }, 0.1, 100, 80);
  assert.deepEqual([exact.corner, exact.vx, exact.vy], [true, 60, 60]);
  // y bounced off the top a moment ago; x arrives now.
  let m = bounceStep({ x: 98, y: 1, vx: 60, vy: 30 }, 0.1, 100, 80); // y ends 4 px from the top
  assert.deepEqual([m.corner, m.vx, m.vy], [true, -60, 30]);
  // x arrives with y 4 px short of the wall: counted now, and the y wall does not count it again.
  m = bounceStep({ x: 99, y: 73, vx: 60, vy: 30 }, 0.1, 100, 80);
  assert.deepEqual([m.corner, m.vx, m.vy], [true, -60, -30]);
  for (let i = 0; i < 10; i++) { m = bounceStep(m, 0.033, 100, 80); assert.equal(m.corner, false); }
  assert.equal(bounceStep({ x: 99, y: 20, vx: 60, vy: 30 }, 0.1, 100, 80).corner, false);
});

test("a corner hit is rare but really happens, on a desktop and on a phone", () => {
  for (const [maxX, maxY, v] of [[1383, 845, 60], [352, 798, 36]]) {
    let m = { x: 200, y: 300, vx: v, vy: v * 0.7713 }, bounces = 0, corners = 0;
    for (let i = 0; i < 30 * 3600 * 20; i++) { // 20 hours at 30 fps
      m = bounceStep(m, 1 / 30, maxX, maxY);
      bounces += m.hit; corners += m.corner;
    }
    assert.ok(corners >= 3 && corners / bounces < 0.04, `${corners} corners in ${bounces} bounces at ${maxX}x${maxY}`);
  }
});
