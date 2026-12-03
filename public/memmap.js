// The memory map: an address rail (left) that scrolls under a fixed cursor, and the answer's blurb streaming past as a hexdump (right).
// All the numbers come from public/pure.js; this file only draws. The rail and the hexdump are hidden from screen readers: the header line,
// the event line and the caller's plain text say the same things.
import { HONEY, MAX_SCORE, WRAP_TEXT, hexRows, memAt, memEvent, memLayout, wraps } from "./pure.js";

const PX = 2; // rail pixels per point
const MID = 80; // the cursor's height in the 160 px rail
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const restart = (e, cls) => { e.classList.remove(cls); void e.offsetWidth; e.classList.add(cls); };

/** {number (Bugillion #), beep(hz, ms, vol): the page's sound, silent unless switched on}. Returns {root, number, place, setMarks, play, stop}. */
export function memMap({ number, beep = () => {} }) {
  const layout = memLayout(number);
  const at = (p) => memAt(p, number, layout);
  const root = el("div", "mm"), head = el("p", "mmhead"), body = el("div", "mmbody"), rail = el("div", "mmrail"), map = el("div", "mmmap");
  const hex = el("pre", "mmhex"), wrapped = el("p", "mmwrap", WRAP_TEXT), ev = el("p", "mmev");
  rail.setAttribute("aria-hidden", "true");
  hex.setAttribute("aria-hidden", "true");
  const put = (cls, p, text) => { const d = el("div", cls, text); d.style.top = p * PX + "px"; map.append(d); return d; };
  for (let p = 0; p <= MAX_SCORE; p += 10) if (!layout.some((g) => Math.abs(g.from - p) <= 6)) put("mmtick", p, at(p).address);
  layout.forEach((g, i) => put(`mmseg s${i}`, g.from, g.name));
  rail.append(map, el("div", "mmcur"));
  body.append(rail, hex);
  root.append(head, body, wrapped, ev);

  let frame = 0, timer = 0, shown = 0;
  function place(points) {
    const m = at(points);
    shown = points;
    map.style.transform = `translateY(${MID - points * PX}px)`;
    head.textContent = `${m.address} · ${m.segment} · ${m.ring}`;
    return m.index;
  }
  const stop = () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  /** Where the crowd stopped, from crowdMarks() ([] below the crowd gate). */
  function setMarks(marks) {
    map.querySelectorAll(".mmmark").forEach((e) => e.remove());
    for (const m of marks) put("mmmark", m.points, `● ${m.pct}% stopped here`);
  }

  /** Back to a still map at `points`: no hexdump, no event. */
  function reset(points) {
    stop();
    root.className = "mm";
    hex.textContent = ev.textContent = "";
    wrapped.hidden = true;
    place(points);
  }

  /** One locked result: the cursor moves from `from` to `to` points (t: its bar value). Resolves when it has arrived. */
  function play({ from, to, t, blurb = "" }, animate) {
    reset(from);
    const e = memEvent(t);
    const lines = t == null ? [] : hexRows(blurb).map((r) => `${r.hex.padEnd(23)}  ${r.ascii}`);
    const done = () => {
      place(to);
      hex.textContent = lines.join("\n");
      ev.textContent = e.text;
      wrapped.hidden = !wraps(from, to);
      root.classList.add("ev-" + e.kind); // the still map keeps the event's colour
    };
    if (!animate) { done(); hex.scrollTop = 0; return Promise.resolve(); }
    root.classList.add("ev-" + e.kind, "go-" + e.kind); // ev-: colour, go-: the one-shot animation
    if (e.kind === "gem" || e.kind === "miss") ev.textContent = e.text; // said first, then the jump (a miss never moves)
    const fast = e.kind === "deep" || e.kind === "gem" || t === HONEY;
    const ms = e.kind === "miss" ? 600 : Math.round((900 + (to - from) * 14) * (fast ? 0.5 : 1));
    return new Promise((resolve) => {
      timer = setTimeout(() => {
        let t0 = 0, seg = place(from);
        const step = (now) => {
          t0 ||= now;
          const k = Math.min(1, (now - t0) / ms), p = Math.round(from + (to - from) * (1 - (1 - k) ** 3));
          const before = shown, i = place(p);
          if (i !== seg) { seg = i; beep(90, 25, 0.08); } // a disk-seek click at each segment boundary
          if (wraps(before, p)) { wrapped.hidden = false; restart(root, "glitch"); beep(55, 180, 0.08); }
          hex.textContent = lines.slice(0, Math.ceil(k * lines.length)).join("\n");
          hex.scrollTop = hex.scrollHeight;
          if (k < 1) { frame = requestAnimationFrame(step); return; }
          done();
          if (e.kind === "deep" || e.kind === "gem") restart(root, "glitch");
          resolve();
        };
        frame = requestAnimationFrame(step);
      }, e.kind === "gem" ? 600 : 0);
    });
  }

  reset(0);
  return { root, number, reset, setMarks, play, stop };
}
