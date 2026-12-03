import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanRefQuery, loadRefs, mapRefHit, mapRefSearch, refPageUrl } from "../src/refs-logic.ts";

const ok = (body) => ({ ok: true, json: async () => body });

test("cleanRefQuery: trim, 1 to 80 characters", () => {
  assert.equal(cleanRefQuery("  wireshark  "), "wireshark");
  assert.equal(cleanRefQuery("a".repeat(80)), "a".repeat(80));
  assert.equal(cleanRefQuery(`  ${"a".repeat(80)}  `), "a".repeat(80));
  assert.equal(cleanRefQuery(""), null);
  assert.equal(cleanRefQuery("   "), null);
  assert.equal(cleanRefQuery("a".repeat(81)), null);
  assert.equal(cleanRefQuery(null), null);
  assert.equal(cleanRefQuery(12), null);
  for (const q of ["a\u0000b", "a\nb", "\twireshark", "a\u007fb", "a\u0085b"]) {
    assert.equal(cleanRefQuery(q), null);
  }
});

test("ref page url, or none when the page path is not the plain kind/rest form", () => {
  assert.equal(refPageUrl("gh:wireshark/wireshark"), "https://ref.lookit.space/ref/gh/wireshark/wireshark/");
  assert.equal(refPageUrl("cm:painter/stump-rf-recon"), "https://ref.lookit.space/ref/cm/painter/stump-rf-recon/");
  assert.equal(refPageUrl("link:example.com/a"), null);
  assert.equal(refPageUrl("tool:nmap"), null);
  assert.equal(refPageUrl("nope"), null);
  assert.equal(refPageUrl("gh:../etc"), null);
});

test("mapRefHit: name and why from the record, page url, repo url when there is no page", () => {
  assert.deepEqual(mapRefHit("gh:hashcat/hashcat", {
    title: "hashcat", why: "Password recovery.", url: "https://github.com/hashcat/hashcat",
  }), {
    id: "gh:hashcat/hashcat",
    url: "https://ref.lookit.space/ref/gh/hashcat/hashcat/",
    name: "hashcat",
    why: "Password recovery.",
  });
  assert.deepEqual(mapRefHit("link:example.com/x", {
    title: "Example", why: "A page.", url: "https://github.com/o/x",
  }), { id: "link:example.com/x", url: "https://github.com/o/x", name: "Example", why: "A page." });
  for (const url of ["https://example.com/x", "https://github.com.example.com/x", "https://github.com@example.com/x", "https://user@github.com/x", "https://github.com:8443/x"]) {
    assert.equal(mapRefHit("link:example.com/x", { url }), null);
  }
  const bare = mapRefHit("gh:wireshark/wireshark", null);
  assert.deepEqual(bare, { id: "gh:wireshark/wireshark", url: "https://ref.lookit.space/ref/gh/wireshark/wireshark/", name: "wireshark" });
  assert.equal("why" in bare, false);
  assert.equal(mapRefHit("link:example.com/x", { title: "x", url: "http://example.com/x" }), null);
  assert.equal(mapRefHit("link:example.com/x", { title: "x", url: "javascript:alert(1)" }), null);
  assert.equal(mapRefHit("gh:wireshark/wireshark", { title: "  Wire\nshark  ", why: "  \n  " }).name, "Wire shark");
  assert.equal("why" in mapRefHit("gh:wireshark/wireshark", { title: "w", why: "  " }), false);
});

test("mapRefSearch: at most 10, skips junk, keeps upstream order", () => {
  const hits = [["", 1], [1, 1], ["gh:o/r0", 0.9], ["gh:o/r0", 0.1]];
  for (let i = 1; i <= 12; i++) hits.push([`gh:o/r${i}`, 0.5]);
  const out = mapRefSearch({ hits, model: "m" }, (id) => ({ title: id, why: "w", url: "https://github.com/o/r" }));
  assert.equal(out.length, 10);
  assert.equal(out[0].id, "gh:o/r0");
  assert.equal(out[9].id, "gh:o/r9");
  assert.equal(mapRefSearch(null, () => null), null);
  assert.equal(mapRefSearch({ model: "m" }, () => null), null);
  assert.deepEqual(mapRefSearch({ hits: [] }, () => null), []);
  assert.deepEqual(mapRefSearch({ hits: "nope" }, () => null), null);
});

test("loadRefs: a search failure is down; a record failure is partial", async () => {
  const signal = AbortSignal.timeout(1000);
  assert.deepEqual(await loadRefs("wireshark", async () => { throw new Error("timeout"); }, signal), { hits: [], down: true });
  let records = 0;
  assert.deepEqual(await loadRefs("wireshark", async (url) => {
    if (url.includes("/r/")) records++;
    return { ok: false, json: async () => ({}) };
  }, signal), { hits: [], down: true });
  assert.equal(records, 0);
  assert.deepEqual(await loadRefs("wireshark", async () => ok({ model: "m" }), signal), { hits: [], down: true });
  assert.deepEqual(await loadRefs("wireshark", async () => ok({ hits: [] }), signal), { hits: [] });

  const calls = [];
  const out = await loadRefs("a&b", async (url, init) => {
    calls.push(url);
    assert.deepEqual(init, { signal, redirect: "manual" });
    if (url.includes("/api/search")) {
      assert.equal(url, "https://ref.lookit.space/api/search?q=" + encodeURIComponent("a&b"));
      return ok({ hits: [["gh:wireshark/wireshark", 0.8], ["gh:secdev/scapy", 0.5], ["link:example.com/a", 0.4]] });
    }
    if (url.endsWith("/r/gh/wireshark/wireshark.json")) return ok({ title: "wireshark", why: "Packet capture.", url: "https://github.com/wireshark/wireshark" });
    if (url.endsWith("/r/gh/secdev/scapy.json")) return ok({});
    throw new Error("unexpected " + url);
  }, signal);
  assert.equal(calls.length, 3);
  assert.deepEqual(out.hits[0], {
    id: "gh:wireshark/wireshark",
    url: "https://ref.lookit.space/ref/gh/wireshark/wireshark/",
    name: "wireshark",
    why: "Packet capture.",
  });
  assert.deepEqual(out.hits[1], {
    id: "gh:secdev/scapy",
    url: "https://ref.lookit.space/ref/gh/secdev/scapy/",
    name: "scapy",
  });
  assert.equal(out.hits.length, 2);
  assert.equal(out.down, undefined);
  // A failed record keeps its bare hit, and the reply is marked partial (not cached).
  const part = await loadRefs("wireshark", async (url) => {
    if (url.includes("/api/search")) return ok({ hits: [["gh:wireshark/wireshark", 0.8]] });
    throw new Error("record down");
  }, signal);
  assert.equal(part.partial, true);
  assert.equal(part.hits.length, 1);
  assert.equal(part.hits[0].id, "gh:wireshark/wireshark");
});
