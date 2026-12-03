// Collision scan for the autocorrect: every name and alias of every day/pack prompt is typed against the OTHER answers of its prompt.
// A hit means: without this answer on the list, that text would correct to a different answer. Marks which ones the pre-generous rules also had.
//   node scripts/fuzzy-scan.mjs
import { readFileSync, readdirSync } from "node:fs";
import { levenshtein, matchGuess, maxTypos, normalise } from "../src/logic.ts";

// The matcher before the generous rules, for the "new" column.
function old(guess, answers) {
  const g = normalise(guess);
  const forms = answers.flatMap((a) => [a.name, ...a.aliases].map((s) => ({ a, n: normalise(s) })));
  const dg = (x) => x.replace(/\D/g, "");
  let best = null, bd = Infinity;
  for (const f of forms) {
    if (f.n === g) return f.a;
    if (f.n[0] !== g[0] || dg(f.n) !== dg(g)) continue;
    const d = levenshtein(g, f.n);
    if (d <= maxTypos(Math.min(g.length, f.n.length)) && d < bd) { best = f.a; bd = d; }
  }
  return best;
}

// Probes of an answer's own forms that a player might type: prefixes (4+ chars, of the form and of each word start), one letter
// dropped, one adjacent swap, and the form with a word's last letter cut. A probe that is itself a form of any answer is an exact
// hit and skipped. A probe that corrects to a DIFFERENT answer than the one it came from is a collision.
const words = (x) => x.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function probes(form) {
  const out = new Set();
  const w = words(form);
  for (let i = 0; i < w.length; i++) {
    const tail = w.slice(i).join(" ");
    const n = normalise(tail);
    for (let k = 4; k < n.length; k++) out.add(tail.replace(/[^\p{L}\p{N}]/gu, "").slice(0, k));
  }
  const n = form.replace(/[^\p{L}\p{N}]/gu, "");
  if (n.length >= 5) for (let i = 1; i < n.length; i++) out.add(n.slice(0, i) + n.slice(i + 1)); // one letter dropped
  if (n.length >= 5) for (let i = 1; i < n.length - 1; i++) out.add(n.slice(0, i) + n[i + 1] + n[i] + n.slice(i + 2)); // swap
  if (w.length > 1) for (let i = 0; i < w.length; i++) if (w[i].length >= 4) out.add(w.map((x, j) => (j === i ? x.slice(0, -1) : x)).join(" "));
  return [...out];
}

let probed = 0, collisions = 0, news = 0;
for (const dir of ["days", "packs"]) {
  for (const f of readdirSync(new URL(`../data/${dir}/`, import.meta.url)).sort()) {
    const set = JSON.parse(readFileSync(new URL(`../data/${dir}/${f}`, import.meta.url), "utf8"));
    for (const p of set.prompts) {
      const exactForms = new Set(p.answers.flatMap((a) => [a.name, ...a.aliases].map(normalise)));
      for (const a of p.answers) {
        const seen = new Set();
        for (const form of [a.name, ...a.aliases]) {
          for (const probe of probes(form)) {
            const key = normalise(probe);
            if (seen.has(probe) || exactForms.has(key)) continue;
            seen.add(probe);
            probed++;
            const m = matchGuess(probe, p.answers);
            if (!m || m.answer === a) continue;
            const isNew = old(probe, p.answers)?.name !== m.answer.name;
            collisions++;
            if (isNew) news++;
            console.log(`${isNew ? "NEW" : "old"} ${dir}/${f} ${p.id}: "${probe}" (from ${a.name} / "${form}") -> ${m.answer.name}`);
          }
        }
      }
    }
  }
}
console.log(`\n${probed} probes; ${collisions} land on a different answer than they came from; ${news} of those are new with the generous rules.`);
