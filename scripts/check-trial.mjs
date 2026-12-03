// The gate every data/trials/<n>.json passes before it ships. Deterministic: it plays the trial with the real shell.
//   node scripts/check-trial.mjs            every data/trials/*.json
import { readFileSync, readdirSync } from "node:fs";
import { boot, run, sha256, tokenize, unbase64 } from "../public/box-logic.js";
import { answers, checkState, publicTrial } from "../src/trial.ts";

const FICTIONAL = ["example", "invalid", "test"];
// Endings that make a bare word look like a real host. File endings that double as country codes (sh, py, so) are left out.
const REAL_TLD = /(?<![\w./-])(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|info|biz|ru|cn|xyz|top|app|dev|uk|us|de|fr|ai|me|edu|gov|mil|online|site|cloud|tech)\b/gi;
const SEA = /\b(seas?|ocean\w*|marine|maritime|nautical|ship(s|ped|ping|wreck)?|boats?|anchors?|harbou?rs?|waves?|tides?|fish(es|ing)?|whales?|sharks?|submarines?|divers?|dives?|diving|reefs?|coral|sail\w*|pirates?|treasure)\b/i;
const OK_IP = /^(0\.0\.0\.0|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/;
const LEVELS = ["easy", "medium", "hard"];

/** Every string in the data, keys included. */
const strings = (v) => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)]) : []);

/** Problems with one trial, as strings. `name` is the file name (<n>.json). */
export function checkTrial(t, name) {
  const bad = [];
  const say = (m) => bad.push(`${name}: ${m}`);
  if (`${t.n}.json` !== name) say(`"n" is ${t.n}, the file name says otherwise`);
  if (!t.title || !t.intro || !t.machine?.files || !t.keep || !Array.isArray(t.objectives)) return say("needs n, title, intro, keep, machine and objectives"), bad;
  const obj = t.objectives, m = t.machine;
  if (obj.length < 10 || obj.length > 12) say(`${obj.length} objectives, needs 10-12`);
  if (new Set(obj.map((o) => o.id)).size !== obj.length) say("objective ids repeat");

  // the machine hangs together
  const users = m.users.map((u) => u.name), pids = m.procs.map((p) => p.pid);
  if (new Set(pids).size !== pids.length) say("process ids repeat");
  for (const [path, f] of Object.entries(m.files)) {
    if (!path.startsWith("/") || path.startsWith("/proc/") || path.endsWith("/")) say(`bad file path ${path}`);
    if (f.owner && !users.includes(f.owner)) say(`${path}: unknown owner ${f.owner}`);
  }
  for (const p of m.procs) { if (!users.includes(p.user)) say(`process ${p.pid}: unknown user ${p.user}`); if (p.exe?.includes("/.") && !m.files[p.exe]) say(`process ${p.pid}: program ${p.exe} is not on the disk`); }
  for (const c of m.conns) if (!pids.includes(c.pid)) say(`connection ${c.local}: no process ${c.pid}`);
  for (const p of t.keep.pids) if (!pids.includes(p)) say(`keep: no process ${p}`);
  for (const f of t.keep.files) if (!m.files[f]) say(`keep: no file ${f}`);

  // objectives: shape, order, evidence
  const seen = publicTrial(t);
  const shown = [t.title, t.intro, ...seen.objectives.flatMap((o) => [o.title, o.ask]), ...t.objectives.flatMap((o) => o.hints)].join("\n").toLowerCase();
  let level = 0;
  for (const o of obj) {
    const at = (x) => say(`${o.id}: ${x}`);
    if (!LEVELS.includes(o.level) || LEVELS.indexOf(o.level) < level) at("levels run easy, medium, hard in order");
    level = Math.max(level, LEVELS.indexOf(o.level));
    if (!o.title || !o.ask || !(o.points > 0)) at("needs title, ask and points");
    if (o.hints?.length !== 3) at("needs 3 hints");
    if (!o.lesson || o.lesson.length > 320) at("needs a lesson of at most 320 characters");
    if ([!!o.check, !!o.choices, !!o.answer || (!o.choices && !!o.parts)].filter(Boolean).length !== 1) { at("needs exactly one of check, choices, or answer/parts"); continue; }
    if (o.choices) {
      if (!o.parts?.length || !o.parts.flat().every((k) => Object.hasOwn(o.choices, k))) at("parts must name choices");
      continue;
    }
    if (!o.solve?.length) { at("needs solve commands"); continue; }
    const s = boot(m), actions = [];
    let cwd = "/root", seenText = "";
    for (const line of o.solve) {
      const r = run(s, line, { cwd });
      if (r.err) at(`solve "${line}" fails: ${r.out}`);
      cwd = r.cwd; actions.push(...r.actions);
      const words = tokenize(line)[0];
      if (words[0]?.t === "echo" && !Object.values(m.files).some((f) => f.content?.includes(words[1]?.t))) at("solve echoes text that is in no file");
      seenText += r.out + "\n";
    }
    if (o.check) {
      if (checkState(t, [])?.solved.includes(o.id)) at("already solved on the untouched machine");
      if (!checkState(t, actions)?.solved.includes(o.id)) at("the solve commands do not satisfy the check");
      continue;
    }
    const wanted = [...(o.answer ? [o.answer[0]] : []), ...(o.parts?.[0] ?? [])];
    for (const w of wanted) {
      // an address:port answer may sit in one column of a table
      if (!seenText.toLowerCase().includes(w.toLowerCase())) at(`"${w}" does not show up in the solve output: not reachable`);
    }
    for (const w of [...(o.answer ?? []), ...(o.parts ?? []).map((p) => p.join(" "))]) {
      if (!answers(o, w)) at(`its own answer "${w}" is not accepted`);
      if (shown.includes(w.toLowerCase())) at(`the answer "${w}" is printed in the title, intro, a question or a hint`);
      for (const other of obj) if (other !== o && !other.check && answers(other, w)) at(`the answer "${w}" also solves ${other.id}`);
    }
    if (o.hashOf) {
      const hash = sha256(m.files[o.hashOf]?.content ?? "");
      const hit = Object.values(m.files).some((f) => f.content?.split("\n").some((l) => l.includes(hash) && l.toLowerCase().includes(o.answer[0].toLowerCase())));
      if (!hit) at(`no known-bad line pairs the fingerprint of ${o.hashOf} with "${o.answer[0]}"`);
    }
  }
  // all fixes together, on one machine
  const s = boot(m), all = obj.filter((o) => o.check).flatMap((o) => (o.solve ?? []).flatMap((l) => run(s, l).actions));
  const end = checkState(t, all);
  for (const o of obj) if (o.check && !end?.solved.includes(o.id)) say(`${o.id}: does not hold after every fix is applied in order`);

  // fictional world only, base64 decoded too
  const text = strings(t).flatMap((x) => [x, ...(x.match(/[A-Za-z0-9+/]{24,}={0,2}/g) ?? []).map((b) => unbase64(b) ?? "")]).join("\n");
  const hosts = [...text.matchAll(/(?:https?:\/\/|[\w.+-]+@)([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)].map((x) => x[1]).concat(text.match(REAL_TLD) ?? []);
  for (const h of new Set(hosts)) if (!FICTIONAL.includes(h.toLowerCase().split(".").pop())) say(`host ${h} is not on a fictional TLD`);
  for (const ip of new Set(text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) ?? [])) if (!OK_IP.test(ip)) say(`address ${ip} is not private or reserved for documentation`);
  const sea = SEA.exec(text);
  if (sea) say(`sea word "${sea[0]}"`);
  return bad;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = readdirSync("data/trials").filter((f) => /\.json$/.test(f));
  const bad = files.flatMap((f) => checkTrial(JSON.parse(readFileSync(`data/trials/${f}`, "utf8")), f));
  if (!files.includes("1.json")) bad.push("data/trials/1.json is missing: weeks without their own trial replay it");
  if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
  console.log("check-trial: ok");
}
