// The owner's 0-day desk.
//   node scripts/zeroday.mjs list <day>
//   node scripts/zeroday.mjs ideas
//   node scripts/zeroday.mjs stats [days]
//   node scripts/zeroday.mjs board
//   node scripts/zeroday.mjs board rm <handle>
//   node scripts/zeroday.mjs accept <day> <prompt-id> "<name>" --tier N [--credit <handle>] --blurb "..." --source <url>
// `list` and `ideas` read ZD_URL (the site, e.g. https://example.org) and ADMIN_TOKEN from your shell's environment; it never prints the token.
// `accept` only edits data/days/<day>.json (and only when the checker passes); deploy afterwards. Scores already given never change.
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkDay } from "./check-day.mjs";

const USAGE = `usage:
  node scripts/zeroday.mjs list <day>
  node scripts/zeroday.mjs ideas
  node scripts/zeroday.mjs stats [days]
  node scripts/zeroday.mjs board
  node scripts/zeroday.mjs board rm <handle>
  node scripts/zeroday.mjs accept <day> <prompt-id> "<name>" --tier N [--credit <handle>] --blurb "..." --source <url>`;

/** Player-typed text on its way to a terminal: no control or invisible formatting characters (no escape sequences). */
export const safe = (s) => String(s ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ");

/** The site to send the token to: https, or http on this machine only. Throws otherwise. */
export function siteOrigin(raw) {
  const u = new URL(raw);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) throw new Error("ZD_URL must be https (http only for localhost)");
  return u.origin;
}

/** A copy of the day with one answer appended to a prompt. Throws on an unknown prompt. */
export function withAnswer(day, promptId, { name, tier, blurb, source, credit }) {
  const d = structuredClone(day);
  const p = d.prompts.find((x) => x.id === promptId);
  if (!p) throw new Error(`no prompt ${promptId} on ${d.day} (${d.prompts.map((x) => x.id).join(", ")})`);
  p.answers.push({ name, aliases: [], tier, blurb, source, ...(credit !== undefined && { credit }) });
  return d;
}

/** Appends the answer to the day file at `path` if the whole file still passes the checker; returns the problems (empty = written). */
export function accept(path, day, promptId, answer) {
  const next = withAnswer(JSON.parse(readFileSync(path, "utf8")), promptId, answer);
  const bad = checkDay(next, `${day}.json`);
  if (!bad.length) writeFileSync(path, JSON.stringify(next, null, 2) + "\n");
  return bad;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET an owner endpoint with the token from the environment. */
async function ownerGet(path) {
  const { ZD_URL, ADMIN_TOKEN } = process.env;
  if (!ZD_URL || !ADMIN_TOKEN) throw new Error("set ZD_URL and ADMIN_TOKEN in your shell first");
  // redirect "error": the token is only ever sent to the address you named.
  const r = await fetch(siteOrigin(ZD_URL) + path, { headers: { authorization: `Bearer ${ADMIN_TOKEN}` }, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status} from ${path}` + (r.status === 401 ? " (wrong token)" : r.status === 404 ? " (unknown day, or the ADMIN_TOKEN secret is not set on the site)" : ""));
  return r.json();
}

/** POST JSON to an owner endpoint; same token and redirect rules as ownerGet. */
async function ownerPost(path, body) {
  const { ZD_URL, ADMIN_TOKEN } = process.env;
  if (!ZD_URL || !ADMIN_TOKEN) throw new Error("set ZD_URL and ADMIN_TOKEN in your shell first");
  const r = await fetch(siteOrigin(ZD_URL) + path, { method: "POST", headers: { authorization: `Bearer ${ADMIN_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status} from ${path}` + (r.status === 401 ? " (wrong token)" : r.status === 404 ? " (no such handle, or the ADMIN_TOKEN secret is not set on the site)" : ""));
  return r.json();
}

/** One profile as a line: handle, link, joined day, days played and the all-time board sum. Player text goes through safe(). */
export const profileLine = (p) => `${safe(p.handle).padEnd(20)} ${safe(p.link ?? "-").padEnd(40)} joined ${safe(p.joined)}  ${String(Number(p.days)).padStart(3)} days  ${String(Number(p.total)).padStart(6)} pts`;

async function board() {
  const { profiles } = await ownerGet("/api/admin/board");
  if (!profiles.length) console.log("no one has joined the board yet");
  for (const p of profiles) console.log(profileLine(p));
  console.log(`\n${profiles.length} on the board`);
}

async function boardRm(handle) {
  await ownerPost("/api/admin/board/remove", { handle });
  console.log(`removed ${safe(handle)}: the profile and every row of it are deleted`);
}

async function list(day) {
  const { prompts } = await ownerGet(`/api/admin/misses?day=${day}`);
  for (const p of prompts) {
    console.log(`\n${p.id}  ${safe(p.text)}`);
    if (!p.misses.length && !p.claims.length) console.log("  nothing yet");
    for (const m of p.misses) console.log(`  ${String(m.count).padStart(5)} x ${safe(m.text)}   (${Number(m.ips)} addresses, first ${safe(m.first)})`);
    for (const c of p.claims) console.log(`  claim: "${safe(c.text)}" by ${c.handle ? safe(c.handle) : "(no handle)"}   ${safe(c.at)}`);
  }
}

async function ideas() {
  const { ideas } = await ownerGet("/api/admin/ideas");
  if (!ideas.length) console.log("no ideas yet");
  for (const i of ideas) {
    console.log(`\n#${Number(i.id)}  ${safe(i.at)}  by ${i.handle ? safe(i.handle) : "(no handle)"}\n  ${safe(i.idea)}`);
    if (i.examples.length) console.log(`  e.g. ${i.examples.map(safe).join(" | ")}`);
  }
}

/** Usage per day: played = devices with a scored answer, finished = all 7 locked, shared = devices that pressed share,
 *  opens = people who opened a shared link, unlock clicks = lock-card button, pay clicks = the button that goes to Stripe. */
async function stats(n) {
  const { unlocks, days } = await ownerGet(`/api/admin/stats?days=${n}`);
  console.log("day          #   played  finished  rate  median  shared  link opens  unlock clicks  pay clicks  countries");
  for (const d of days) {
    const rate = d.players ? Math.round((100 * d.done) / d.players) + "%" : "-";
    console.log(`${safe(d.day)} ${String(Number(d.number)).padStart(3)} ${String(Number(d.players)).padStart(8)} ${String(Number(d.done)).padStart(9)} ${rate.padStart(5)} ${String(d.median ?? "-").padStart(7)} ${String(Number(d.shares)).padStart(7)} ${String(Number(d.opens)).padStart(11)} ${String(Number(d.unlockClicks)).padStart(14)} ${String(Number(d.buyClicks)).padStart(11)}  ${d.countries.map((c) => `${safe(c.cc)} ${Number(c.n)}`).join(", ")}`);
  }
  console.log(`\npaid unlocks, all time: ${Number(unlocks)}`);
}

async function main(argv) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { tier: { type: "string" }, credit: { type: "string" }, blurb: { type: "string" }, source: { type: "string" } } });
  const [cmd, day, promptId, name, ...rest] = positionals;
  if (cmd === "list" && DAY_RE.test(day ?? "") && !promptId) return list(day);
  if (cmd === "ideas" && !day) return ideas();
  if (cmd === "board" && !day) return board();
  if (cmd === "board" && day === "rm" && promptId && !name) return boardRm(promptId);
  if (cmd === "stats" && /^\d{0,2}$/.test(day ?? "") && !promptId) return stats(day || 7);
  if (cmd === "accept" && DAY_RE.test(day ?? "") && promptId && name?.trim() && !rest.length && /^[0-5]$/.test(values.tier ?? "") && values.blurb && values.source) {
    const path = new URL(`../data/days/${day}.json`, import.meta.url);
    const bad = accept(path, day, promptId, { name: name.trim(), tier: Number(values.tier), blurb: values.blurb, source: values.source, credit: values.credit });
    if (bad.length) throw new Error(`not written, the checker says:\n${bad.join("\n")}`);
    console.log(`added "${name.trim()}" to ${day} ${promptId}; the checker passes. commit and deploy to publish it.`);
    return;
  }
  throw new Error(USAGE);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
