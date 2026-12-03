// The gate every data/sus/YYYY-MM-DD.json passes before it ships. Deterministic: no model judges anything here.
//   node scripts/check-sus.mjs            every data/sus/*.json
import { readFileSync, readdirSync } from "node:fs";

const FIRST = "2026-11-30"; // sus #1; earlier files are rejected
const KINDS = ["email", "sms", "url", "login", "qr"];
// Only fictional hosts: *.example, or one of these made-up TLDs. A real brand never appears (the denylist is a backstop, not the rule).
const TLDS = ["example", "invalid", "test"];
const BRANDS = ["paypal", "microsoft", "google", "apple", "amazon", "netflix", "dhl", "fedex", "ups", "irs", "chase", "wells fargo", "bank of america"];

/** Problems with one day's items, as strings. `name` is the file name (YYYY-MM-DD.json). */
export function checkSus(items, name) {
  const bad = [];
  const say = (m) => bad.push(`${name}: ${m}`);
  if (!Array.isArray(items) || items.length !== 8) return say("needs exactly 8 items"), bad;
  if (new Set(items.map((i) => i.id)).size !== 8) say("ids repeat");
  for (const i of items) {
    const at = (m) => say(`${i.id}: ${m}`);
    if (!i.id || typeof i.id !== "string") at("no id");
    if (!KINDS.includes(i.kind)) at(`kind must be one of ${KINDS.join(", ")}`);
    if (!["phish", "legit"].includes(i.label)) at('label must be "phish" or "legit"');
    if (!i.from || !i.body) at("needs from and body");
    if (i.body?.length > 280) at(`body is ${i.body.length} chars, at most 280`);
    if (!Array.isArray(i.tells) || i.tells.length < 1 || i.tells.length > 3) at("needs 1-3 tells");
    const text = [i.from, i.subject, i.body, i.url, ...(i.tells ?? [])].filter(Boolean).join("\n");
    for (const m of text.matchAll(/https?:\/\/([^\s/:?#"')]+)/gi)) {
      const tld = m[1].toLowerCase().split(".").pop();
      if (!TLDS.includes(tld)) at(`URL host ${m[1]} is not on a fictional TLD`);
    }
    for (const m of text.replace(/[\w.+-]+@/g, "@").matchAll(/(?:@|\b)([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*)\b/gi)) {
      if (!TLDS.includes(m[1].toLowerCase().split(".").pop())) at(`host ${m[1]} is not on a fictional TLD`);
    }
    if (i.url && !/^https?:\/\/[^\s]+$/.test(i.url)) at("url must be one http(s) link");
    const low = text.toLowerCase();
    for (const b of BRANDS) if (new RegExp(`\\b${b}\\b`).test(low)) at(`mentions the real brand "${b}"`);
  }
  const phish = items.filter((i) => i.label === "phish").length;
  if (phish < 3 || phish > 5) say(`${phish} phish of 8, keep it between 3 and 5`);
  return bad;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const bad = [];
  for (const f of readdirSync("data/sus").filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()) {
    if (f < FIRST) bad.push(`${f}: dated before sus #1 (${FIRST})`);
    bad.push(...checkSus(JSON.parse(readFileSync(`data/sus/${f}`, "utf8")), f));
  }
  if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
  console.log("check-sus: ok");
}
