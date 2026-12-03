// Before/after table for FUZZY.md: typos of real day-file answers, old matcher vs new. node scripts/fuzzy-typos.mjs
import { readFileSync } from "node:fs";
import { levenshtein, matchGuess, maxTypos, normalise } from "../src/logic.ts";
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
const cases = [
  ["2026-11-27", "p1", ["heartbleed bug", "hartbleed", "shelshock", "eternalblu", "bluekep", "dirty cow", "poodl", "zerologn", "printnightmar"]],
  ["2026-11-27", "p2", ["stuxnt", "wannacy", "confiker", "code rd", "sql slamer", "mydom", "morris"]],
  ["2026-11-27", "p4", ["lazarus", "sandwurm", "kimsuk", "scatered spider", "turlaa"]],
  ["2026-11-27", "p7", ["lockbi", "ryuk", "darksid", "blackcta", "locky"]],
  ["2026-12-01", "p2", ["process explorr", "autorun", "psexec", "sysmn", "procdum"]],
  ["2026-12-01", "p3", ["blowfsh", "twofihs", "serpnt", "camelia"]],
  ["2026-12-01", "p4", ["mirari", "emotett", "trickbt", "kerberoast"]],
  ["2026-12-03", "p1", ["bitwarde", "lastpas", "keepas", "dashlan", "nordpas"]],
  ["2026-12-03", "p4", ["alan turin", "diffe", "schnier", "rivst", "shanon", "rejewsky"]],
  ["2026-12-03", "p5", ["pegasu", "finfisher", "predtor", "flexispi"]],
  ["2026-12-03", "p7", ["cowri", "kippo", "dionae", "honeyd", "endlesh", "t pot"]],
];
const fmt = (a) => (a ? a.name : "-");
let n = 0;
for (const [day, id, guesses] of cases) {
  const p = JSON.parse(readFileSync(new URL(`../data/days/${day}.json`, import.meta.url), "utf8")).prompts.find((x) => x.id === id);
  for (const g of guesses) {
    const o = old(g, p.answers), m = matchGuess(g, p.answers);
    n++;
    console.log(`${day} ${id}  ${g.padEnd(17)} before: ${fmt(o).padEnd(22)} after: ${m ? (m.exact ? "= " : "~ ") + m.answer.name : "-"}`);
  }
}
console.log(`${n} typos`);
