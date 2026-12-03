// sudo ku: a daily 8x8 sudoku (2x4 boxes, digits 0-7 shown as chmod triplets). No server: the puzzle comes from the UTC date.
// The pure part (rng, solver, generator, share text) has no DOM and is tested; sudokuApp() at the bottom is the window.

export const PERMS = ["---", "--x", "-w-", "-wx", "r--", "r-x", "rw-", "rwx"];
export const EPOCH = "2026-11-29"; // sudo ku #1 (launch day)
const N = 8;
// 8 rows x 8 cols, boxes 2 rows x 4 cols: 4 box-rows x 2 box-cols = 8 boxes.
const box = (i) => Math.floor(i / 8 / 2) * 2 + Math.floor((i % 8) / 4);
const PEERS = Array.from({ length: 64 }, (_, i) => {
  const r = Math.floor(i / 8), c = i % 8, s = new Set();
  for (let j = 0; j < 64; j++) if (j !== i && (Math.floor(j / 8) === r || j % 8 === c || box(j) === box(i))) s.add(j);
  return [...s];
});

/** Seeded PRNG (mulberry32) from any string; the same string gives the same sequence everywhere. */
export function rng(seed) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = Math.imul(h ^ (h >>> 16), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const shuffle = (a, rnd) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Count solutions of `g` (array of 64, -1 = empty) up to `max`; fills `g` with the first solution found when `keep`. */
export function countSolutions(g, max = 2, rnd = null) {
  g = g.slice();
  let n = 0, first = null;
  (function go() {
    let best = -1, opts = null;
    for (let i = 0; i < 64; i++) {
      if (g[i] >= 0) continue;
      const used = new Set(PEERS[i].map((p) => g[p]));
      const o = [];
      for (let d = 0; d < N; d++) if (!used.has(d)) o.push(d);
      if (!opts || o.length < opts.length) { best = i; opts = o; if (o.length < 2) break; }
    }
    if (best < 0) { n++; first ??= g.slice(); return; }
    if (rnd) shuffle(opts, rnd);
    for (const d of opts) { g[best] = d; go(); if (n >= max) break; }
    g[best] = -1;
  })();
  return { n, first };
}

/** The puzzle for a UTC date "YYYY-MM-DD": `{puzzle, solution}`, 64-entry arrays (puzzle: -1 = empty). Same date, same puzzle. */
export function makePuzzle(date) {
  const rnd = rng("zero-daily sudo ku " + date);
  const solution = countSolutions(Array(64).fill(-1), 1, rnd).first;
  const puzzle = solution.slice(), target = 22 + Math.floor(rnd() * 7);
  let givens = 64;
  for (const i of shuffle([...Array(64).keys()], rnd)) {
    if (givens <= target) break;
    const keep = puzzle[i];
    puzzle[i] = -1;
    if (countSolutions(puzzle, 2).n === 1) givens--; else puzzle[i] = keep; // dropping this one would allow a second answer
  }
  return { puzzle, solution };
}

/** sudo ku number for a date (#1 = 2026-11-29). */
export const sudokuNumber = (date) => Math.round((Date.parse(date) - Date.parse(EPOCH)) / 864e5) + 1;

/** "04:12" from milliseconds. */
export const mmss = (ms) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

/** Cells that disagree with the solution (filled but wrong). */
export const wrongCells = (grid, solution) => grid.flatMap((v, i) => (v >= 0 && v !== solution[i] ? [i] : []));

/** "sudo ku #3 · 04:12", a row of 8 blocks (▓ = row never flagged wrong, ░ = flagged), the URL. */
export function sudokuShare(number, ms, badRows) {
  const row = Array.from({ length: 8 }, (_, r) => (badRows.includes(r) ? "░" : "▓")).join("");
  return `sudo ku #${number} · ${mmss(ms)}\n${row}\nhttps://zero.lookit.space`;
}

// ---------- the window ----------
// `h` = {el, load, save} from app.js (DOM helper and the try/catch storage). Returns a stop function (timer).
export function sudokuApp(body, { el, load, save }) {
  const date = new Date().toISOString().slice(0, 10), num = sudokuNumber(date);
  const { puzzle, solution } = makePuzzle(date);
  const key = "zd:sudoku:" + date;
  let st = { grid: puzzle.slice(), ms: 0, bad: [], done: false };
  try { const s = JSON.parse(load(key)); if (s && s.grid?.length === 64 && s.grid.every((v, i) => puzzle[i] < 0 || v === puzzle[i])) st = { ...st, ...s }; } catch {}
  const persist = () => save(key, JSON.stringify({ ...st, ms: elapsed() })); // saved time includes the running clock
  let sel = -1, t0 = 0, timer = 0, flagged = [];

  const pad = el("div", "pad"), hud = el("p", "hud"), board = el("div", "sk"), keys = el("div", "skkeys"), note = el("p", "note"), acts = el("p");
  const cells = Array.from({ length: 64 }, (_, i) => {
    const b = el("button", "skc");
    b.type = "button";
    b.dataset.r = Math.floor(i / 8); b.dataset.c = i % 8; b.dataset.box = box(i);
    b.onclick = () => { sel = i; paint(); };
    return b;
  });
  board.append(...cells);
  board.setAttribute("role", "grid");
  const pad8 = PERMS.map((p, d) => { const b = el("button", "", p); b.type = "button"; b.setAttribute("aria-label", `${d} ${p}`); b.onclick = () => put(d); return b; });
  const clr = el("button", "", "clear"); clr.type = "button"; clr.onclick = () => put(-1);
  keys.append(...pad8, clr);
  const chk = el("button", "", "check (+30s)"); chk.type = "button";
  acts.append(chk);
  pad.append(hud, board, keys, note, acts);
  body.replaceChildren(pad);

  const elapsed = () => st.ms + (t0 ? Date.now() - t0 : 0);
  function paint() {
    cells.forEach((b, i) => {
      const v = st.grid[i];
      b.textContent = v >= 0 ? PERMS[v] : "";
      b.classList.toggle("given", puzzle[i] >= 0);
      b.classList.toggle("sel", i === sel);
      b.classList.toggle("wrong", flagged.includes(i));
      b.disabled = st.done;
      b.setAttribute("aria-label", `row ${Math.floor(i / 8) + 1} column ${(i % 8) + 1} ${v >= 0 ? PERMS[v] : "empty"}`);
    });
    hud.textContent = `sudo ku #${num}  |  ${mmss(elapsed())}`;
    keys.hidden = acts.hidden = st.done;
  }
  function tick() { hud.textContent = `sudo ku #${num}  |  ${mmss(elapsed())}`; }
  function startClock() { if (!t0 && !st.done) { t0 = Date.now(); timer = setInterval(tick, 1000); } }
  function stopClock() { if (t0) { st.ms += Date.now() - t0; t0 = 0; } clearInterval(timer); }

  function put(d) {
    if (sel < 0 || puzzle[sel] >= 0 || st.done) return;
    startClock();
    st.grid[sel] = d;
    flagged = flagged.filter((i) => i !== sel);
    note.textContent = "";
    if (st.grid.every((v, i) => v === solution[i])) return finish();
    persist(); paint();
  }
  chk.onclick = () => {
    startClock();
    flagged = wrongCells(st.grid, solution);
    for (const i of flagged) { const r = Math.floor(i / 8); if (!st.bad.includes(r)) st.bad.push(r); }
    st.ms += 30000; // a check costs 30 s
    note.textContent = flagged.length ? `${flagged.length} wrong, flagged in red. +30s` : "no wrong cells so far. +30s";
    persist(); paint();
  };
  function finish() {
    stopClock(); st.done = true; flagged = []; persist();
    let best = {};
    try { best = JSON.parse(load("zd:sudoku:best")) || {}; } catch {}
    const prev = best[date], isBest = !Object.values(best).some((m) => m < st.ms);
    best[date] = Math.min(prev ?? Infinity, st.ms);
    save("zd:sudoku:best", JSON.stringify(best));
    paint();
    const text = sudokuShare(num, st.ms, st.bad);
    const share = el("button", "big", navigator.share ? "share" : "copy result"); share.type = "button";
    share.onclick = async () => { try { navigator.share ? await navigator.share({ text }) : await navigator.clipboard.writeText(text); share.textContent = "done"; } catch { share.textContent = "could not copy"; } };
    note.textContent = `solved in ${mmss(st.ms)}` + (isBest ? " · your best time" : "") + ". A new puzzle is up at 00:00 UTC.";
    pad.append(el("pre", "skshare", text), share);
  }
  const onKey = (e) => {
    if (!body.isConnected || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input,textarea,select,[contenteditable]") || !body.closest(".win")?.classList.contains("on")) return;
    if (/^[0-7]$/.test(e.key)) put(+e.key); else if (e.key === "Backspace" || e.key === "Delete") put(-1);
  };
  addEventListener("keydown", onKey);
  paint();
  if (st.done) { st.done = false; finish(); } // reopen a solved day: show the result again (best time unchanged)
  const stop = () => { stopClock(); if (!st.done) persist(); };
  addEventListener("pagehide", stop);
  return () => { stop(); removeEventListener("keydown", onKey); removeEventListener("pagehide", stop); };
}
