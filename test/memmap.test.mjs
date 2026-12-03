import { test } from "node:test";
import assert from "node:assert/strict";
import { CROWD, HONEY, MAX_SCORE, WRAP_AT, WRAP_TEXT, bandFor, crowdMarks, hexRows, memAt, memEvent, memLayout, memStops, wraps } from "../public/pure.js";

const NUMBERS = [1, 2, 5, 37, 365, 99999];
const all = (n) => Array.from({ length: MAX_SCORE + 1 }, (_, p) => memAt(p, n));

test("memory map: top to bottom, addresses fall inside every segment, rings follow the score bands", () => {
  for (const n of NUMBERS) {
    const m = all(n);
    assert.deepEqual([...new Set(m.map((x) => x.segment))], ["stack", "shared libs", "heap", ".bss/.data", ".text", "null page", "kernel", "hypervisor/VMCS", "SMRAM", "ME firmware"]);
    m.forEach((x, p) => {
      assert.equal(x.ring, bandFor(p).name);
      if (p && m[p - 1].segment === x.segment) assert.ok(BigInt(x.address) < BigInt(m[p - 1].address), `#${n} at ${p}`);
    });
    // userspace is a real layout: each segment lies wholly below the one above it
    for (let p = 1; p <= 250; p++) assert.ok(BigInt(m[p].address) < BigInt(m[p - 1].address), `#${n} at ${p}`);
    for (const [from, segment] of [[351, "hypervisor/VMCS"], [450, "SMRAM"], [600, "ME firmware"]]) assert.deepEqual([m[from].segment, m[from - 1].segment !== segment], [segment, true]);
    assert.deepEqual([m[150].segment, m[150].ring, m[151].segment, m[151].ring], ["heap", "user", ".bss/.data", "root"]);
    assert.ok(m[0].address.startsWith("0x7ffd"));
    assert.ok(Math.abs(Number(BigInt(m[240].address)) - 0x400000) < 0x100000);
  }
});

test("memory map: 0x0 at 250, the underflow at exactly 251", () => {
  assert.equal(WRAP_AT, 251);
  for (const n of NUMBERS) {
    assert.deepEqual(memAt(250, n), { address: "0x0", segment: "null page", ring: "root", index: 5 });
    assert.deepEqual(memAt(251, n), { address: "0xffffffffffffffff", segment: "kernel", ring: "ring 0", index: 6 });
    assert.ok(memAt(350, n).address.startsWith("0xffffffff"));
  }
  assert.ok(WRAP_TEXT.endsWith(memAt(251, 1).address));
  assert.deepEqual([wraps(240, 250), wraps(250, 251), wraps(0, 700), wraps(251, 260)], [false, true, true, false]);
  assert.equal(memAt(-5, 1).address, memAt(0, 1).address);
  assert.equal(memAt(900, 1).address, memAt(700, 1).address);
});

test("daily ASLR: the same number gives the same map, the next day a different one", () => {
  assert.deepEqual(memLayout(5), memLayout(5));
  for (let n = 1; n < 400; n++) assert.notEqual(memAt(0, n).address + memAt(230, n).address, memAt(0, n + 1).address + memAt(230, n + 1).address, `#${n}`);
  assert.ok(new Set(Array.from({ length: 100 }, (_, n) => memAt(0, n + 1).address)).size >= 95); // 16 random bits: a rare repeat is fine
});

test("cursor moves, outcome events, hexdump rows", () => {
  assert.deepEqual(memStops([3, null, HONEY]), [{ from: 0, to: 60 }, { from: 60, to: 60 }, { from: 60, to: 65 }]);
  assert.deepEqual([null, HONEY, 5, 4, 0].map((t) => memEvent(t).kind), ["miss", "honey", "gem", "deep", "move"]);
  assert.deepEqual([null, HONEY, 5].map((t) => memEvent(t).text), ["segfault (core dumped)", "stack canary tripped", "page fault... handled"]);
  assert.deepEqual(hexRows("Hi, bug é!"), [{ hex: "48 69 2c 20 62 75 67 20", ascii: "Hi, bug " }, { hex: "c3 a9 21", ascii: "..!" }]);
  assert.deepEqual(hexRows(""), []);
});

test("crowd marks: none below the crowd gate, else the busiest real buckets", () => {
  const hist = Array(71).fill(0);
  hist[12] = 34; hist[25] = 20; hist[40] = 10; hist[50] = 6; hist[60] = 4;
  assert.deepEqual(crowdMarks(hist, 100, CROWD - 1), []);
  assert.deepEqual(crowdMarks(hist, 19, CROWD), []);
  assert.deepEqual(crowdMarks(hist, 100, CROWD), [{ points: 120, pct: 34 }, { points: 250, pct: 20 }, { points: 400, pct: 10 }]);
});
