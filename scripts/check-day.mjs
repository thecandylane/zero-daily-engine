// The gate every day file passes before it ships. Deterministic: no model judges anything here.
//   node scripts/check-day.mjs                      every data/days/*.json and data/packs/*.json, plus the checks across days
//   node scripts/check-day.mjs data/packs/<id>.json [--urls]
//   node scripts/check-day.mjs data/days/2026-12-04.json [--urls]
// --urls also fetches every source link and reports any that do not answer 2xx (slow: one request per answer).
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { matchAnswer, normalise, ringLabel } from "../src/logic.ts";
import { cleanNick } from "../src/room-logic.ts";

const FIRST = "2026-11-27"; // Bugillion #1
// From MIN_FROM on (the pipeline days): at least 40 answers, a tier-0 answer, https links only. The first week was looser.
const MIN_ANSWERS = 40;
const MIN_FROM = "2026-12-04";
// A pack: 10 prompts, the same rules as a pipeline day, but a narrow prompt may hold fewer answers.
const PACK_PROMPTS = 10;
const PACK_MIN_ANSWERS = 15;
const MAX_HONEY = 1; // per prompt
const HONEY_TIER_MAX = 2; // deeper answers are real deep cuts, never traps

// A credit is shown to every player: the LAN nickname rules, already trimmed.
const creditOk = (c) => cleanNick(c, []) === c;
// The plain-words line under a prompt: it spells out jargon and must never name an answer.
const PLAIN_MAX = 110;
const words = (x) => x.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");
const CREDIT_RULE = "credit must be 1-16 letters, digits, space, _ or -, with no space at either end";

/** Problems with one day file, as strings. `name` is the file name (YYYY-MM-DD.json). */
export function checkDay(d, name) {
  const bad = [];
  const say = (m) => bad.push(`${name}: ${m}`);
  if (d.day !== name.slice(0, 10)) say(`"day" is ${d.day}, the file name says ${name.slice(0, 10)}`);
  const want = Math.round((Date.parse(d.day) - Date.parse(FIRST)) / 864e5) + 1;
  if (d.number !== want) say(`"number" is ${d.number}, ${d.day} is Bugillion #${want}`);
  if (d.prompts?.length !== 7) return say("needs exactly 7 prompts"), bad;
  checkPrompts(d.prompts, say, d.day >= MIN_FROM, MIN_ANSWERS);
  // The teaser shows a day early, so it may name topics but never one of the day's own answers (whole words, any run of them).
  if (d.teaser !== undefined) {
    const t = ` ${words(String(d.teaser))} `;
    if (typeof d.teaser !== "string" || !d.teaser.trim() || d.teaser.length > 60) say("teaser must be a string of 1 to 60 characters");
    else for (const p of d.prompts) for (const a of p.answers) for (const n of [a.name, ...(a.aliases ?? [])]) if (words(n) && t.includes(` ${words(n)} `)) say(`teaser contains the answer "${n}" (${p.id})`);
  }
  return bad;
}

/** The rules every prompt list passes, a day's or a pack's. `strict`: at least `min` answers, every ring reachable, https only. */
function checkPrompts(prompts, say, strict, min) {
  if (new Set(prompts.map((p) => p.id)).size !== prompts.length) say("prompt ids repeat");
  for (const p of prompts) {
    const at = (m) => say(`${p.id}: ${m}`);
    if (!p.text?.trim()) at("no text");
    if (p.credit !== undefined && !creditOk(p.credit)) at(CREDIT_RULE);
    if (p.plain !== undefined) {
      if (typeof p.plain !== "string" || !p.plain.trim() || p.plain.length > PLAIN_MAX) at(`plain must be a string of 1 to ${PLAIN_MAX} characters`);
      else {
        const t = ` ${words(p.plain)} `;
        for (const a of p.answers) for (const n of [a.name, ...(a.aliases ?? [])]) if (words(n) && t.includes(` ${words(n)} `)) at(`plain contains the answer "${n}"`);
      }
    }
    const gems = p.answers.filter((a) => a.tier === 5).length;
    if (gems !== 1) at(`${gems} gems, needs exactly one tier-5 answer`);
    if (p.answers.length > 120) at(`${p.answers.length} answers, at most 120`);
    if (strict && p.answers.length < min) at(`${p.answers.length} answers, at least ${min}`);
    // Every ring must be reachable: below 100 players the share alone can never reach ring -2 (tier 4), so the curated tiers must.
    // A honeypot scores flat points, so it does not make its ring reachable.
    if (strict) for (let t = 0; t <= 4; t++) if (!p.answers.some((a) => a.tier === t && !a.honeypot)) at(`no tier-${t} answer, so ${ringLabel(t)} is unreachable`);
    const honey = p.answers.filter((a) => a.honeypot === true).length;
    if (honey > MAX_HONEY) at(`${honey} honeypots, at most ${MAX_HONEY}`);
    const owner = new Map();
    for (const a of p.answers) {
      const who = `${p.id}/${a.name}`;
      if (!(Number.isInteger(a.tier) && a.tier >= 0 && a.tier <= 5)) say(`${who}: tier ${a.tier}`);
      if (a.honeypot !== undefined && typeof a.honeypot !== "boolean") say(`${who}: honeypot must be true or false`);
      if (a.credit !== undefined && !creditOk(a.credit)) say(`${who}: ${CREDIT_RULE}`);
      if (a.honeypot && a.tier > HONEY_TIER_MAX) say(`${who}: a tier-${a.tier} answer cannot be a honeypot (tier ${HONEY_TIER_MAX} at most)`);
      if (!Array.isArray(a.aliases)) say(`${who}: aliases is not a list`);
      if (!a.blurb?.trim()) say(`${who}: no blurb`);
      else if (a.blurb.length > 240) say(`${who}: blurb over 240 characters`);
      if (!(strict ? /^https:\/\/\S+$/ : /^https?:\/\/\S+$/).test(a.source ?? "")) say(`${who}: source must be one ${strict ? "https" : "http(s)"} link`);
      for (const s of [a.name, ...(a.aliases ?? [])]) {
        const n = normalise(s);
        if (!n) { say(`${who}: "${s}" is empty after normalising`); continue; }
        if (owner.has(n) && owner.get(n) !== a) say(`${p.id}: "${s}" is claimed by ${owner.get(n).name} and ${a.name}`);
        owner.set(n, a);
        if (matchAnswer(s, p.answers) !== a) say(`${who}: typing "${s}" lands on ${matchAnswer(s, p.answers)?.name ?? "nothing"}`);
      }
    }
  }
}

/** Problems with one pack file, as strings. `name` is the file name (<id>.json). */
export function checkPack(d, name) {
  const bad = [];
  const say = (m) => bad.push(`${name}: ${m}`);
  if (!/^[a-z0-9-]{1,40}$/.test(d.id ?? "") || `${d.id}.json` !== name) say(`"id" is ${d.id}: lowercase letters, digits and dashes, matching the file name`);
  if (!d.name?.trim()) say("no name");
  if (d.prompts?.length !== PACK_PROMPTS) return say(`needs exactly ${PACK_PROMPTS} prompts`), bad;
  checkPrompts(d.prompts, say, true, PACK_MIN_ANSWERS);
  return bad;
}

/** Problems across all days: gaps in the dates, and a prompt asked twice. */
export function checkAcross(days) {
  const bad = [];
  const seen = new Map();
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  sorted.forEach((d, i) => {
    if (i && Date.parse(d.day) - Date.parse(sorted[i - 1].day) !== 864e5) bad.push(`gap before ${d.day}: the latest day would repeat`);
    for (const p of d.prompts ?? []) {
      const k = normalise(p.text ?? "");
      if (seen.has(k)) bad.push(`${d.day}/${p.id}: "${p.text}" was already asked on ${seen.get(k)}`);
      else seen.set(k, d.day);
    }
  });
  return bad;
}

async function checkUrls(d, name) {
  const bad = [];
  const urls = [...new Set(d.prompts.flatMap((p) => p.answers.map((a) => a.source)))];
  for (let i = 0; i < urls.length; i += 8) {
    await Promise.all(urls.slice(i, i + 8).map(async (u) => {
      try {
        const r = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "user-agent": "zero-daily-link-check" } });
        if (!r.ok) bad.push(`${name}: ${r.status} ${u}`);
      } catch (e) { bad.push(`${name}: ${e.name} ${u}`); }
    }));
  }
  return bad;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const urls = args.includes("--urls");
  const dir = "data/days";
  const all = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => `${dir}/${f}`);
  const packs = existsSync("data/packs") ? readdirSync("data/packs").filter((f) => f.endsWith(".json")).map((f) => `data/packs/${f}`) : [];
  const files = args.filter((a) => a !== "--urls");
  const load = (f) => JSON.parse(readFileSync(f, "utf8"));
  const bad = [];
  for (const f of files.length ? files : [...all, ...packs]) {
    const name = f.split("/").pop();
    let d;
    try { d = load(f); } catch (e) { bad.push(`${name}: not valid JSON (${e.message})`); continue; }
    bad.push(...(/(^|\/)packs\//.test(f) ? checkPack : checkDay)(d, name));
    if (urls) bad.push(...(await checkUrls(d, name)));
  }
  if (!files.length) bad.push(...checkAcross(all.map(load)));
  console.log(bad.length ? bad.join("\n") : "ok");
  process.exit(bad.length ? 1 : 0);
}
