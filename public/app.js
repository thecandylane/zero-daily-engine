// Plain page script: an ES module, no framework, no bundler.
import { CHORD_HZ, CROWD, PROMPT_MS, HIRE_URL, HONEY_MARK, HONEY_NOTE, barChar, barOf, blipHz, creditLine, gearView, keepRejected, liveText, memEvent, memStops, WRAP_TEXT, wraps, nextRunText, promptByLine, pointsFor, logText } from "./pure.js";
import { sudokuApp } from "./sudoku.js";
import { susApp } from "./sus.js";
import { lanApp } from "./lan.js";
import { bugreportApp } from "./bugreport.js";
import { memMap } from "./memmap.js";
import { exploitleApp } from "./box.js";
import { boardApp } from "./board.js";
import { mountWallpaper } from "./wallpaper.js";
import { catchSection, el, plural, remindButton, renderResults } from "./results.js";

const LIMIT = PROMPT_MS; // ms per prompt; the Worker enforces it for the daily (with 5 s of slack), the page only shows it
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

// localStorage can throw (private mode, blocked site data): fall back to memory for this page load.
const mem = {};
const load = (k) => { try { return localStorage.getItem(k); } catch { return mem[k] ?? null; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { mem[k] = v; } };

// ---------- sound + haptics: off by default, WebAudio only, one context made on a user gesture ----------
let sndOn = load("zd:snd") === "1", actx = null;
function beep(hz, ms, vol = 0.04) {
  if (!sndOn) return;
  try {
    actx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === "suspended") actx.resume();
    const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
    o.type = "square"; o.frequency.value = hz;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + ms / 1000);
  } catch { /* no audio: stay silent */ }
}
// iOS/Safari only start a context from a gesture: when sound was left on, the first tap or key makes it.
const wake = () => { if (!sndOn) return; try { actx ??= new (window.AudioContext || window.webkitAudioContext)(); actx.resume(); } catch {} };
for (const ev of ["pointerdown", "keydown"]) document.addEventListener(ev, wake, { capture: true, once: false, passive: true });
const buzz = (ms) => { if (sndOn) try { navigator.vibrate?.(ms); } catch {} };
const sndBtn = document.getElementById("snd");
const showSnd = () => sndBtn.setAttribute("aria-pressed", String(sndOn));
sndBtn.onclick = () => { sndOn = !sndOn; save("zd:snd", sndOn ? "1" : "0"); showSnd(); beep(440, 60); }; // the click is the gesture that creates the context
showSnd();

let device = load("zd:device");
if (!device) {
  device = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + String(Date.now());
  save("zd:device", device);
}

// ---------- pixel art: rows of letters become an inline SVG grid ("." is empty) ----------
const PAL = { k: "#000", w: "#fff", a: "#aaa", d: "#555", r: "#ff5555", g: "#55ff55", y: "#ffff55", c: "#55ffff", b: "#5555ff", m: "#ff55ff" };
function px(rows, w) {
  let r = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      let n = 1;
      while (row[x + n] === row[x]) n++;
      if (row[x] !== ".") r += `<rect x="${x}" y="${y}" width="${n}" height="1" fill="${PAL[row[x]]}"/>`;
      x += n;
    }
  });
  return `<svg viewBox="0 0 ${rows[0].length} ${rows.length}" width="${w}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${r}</svg>`;
}
const doc = (c) => ["..aaaaaa....", "..awwwwaa...", "..awwwwawa..", "..awwwwaaaa.", "..awwwwwwwa.", `..aw${c}${c}${c}${c}${c}wa.`, "..awwwwwwwa.", `..aw${c}${c}${c}${c}wwa.`, "..awwwwwwwa.", `..aw${c}${c}${c}${c}${c}wa.`, "..awwwwwwwa.", "..aaaaaaaaa."];
const ART = {
  bug: ["..a......a..", "...a....a...", "....gggg....", "...gwkgwkg..", "..gggggggg..", "a.ggrggrgg.a", ".agggggggga.", "a.ggrggrgg.a", ".a.gggggg.a.", "...gggggg...", "....gggg...."],
  inf: ["............", "............", "..cc....cc..", ".c..c..c..c.", "c....cc....c", "c....cc....c", ".c..c..c..c.", "..cc....cc..", "............", "............"],
  log: doc("g"),
  txt: doc("k"),
  report: doc("r"),
  target: ["....rrrr....", "..rrwwwwrr..", ".rww....wwr.", ".rw..rr..wr.", "rw..rrrr..wr", "rw..rrrr..wr", ".rw..rr..wr.", ".rww....wwr.", "..rrwwwwrr..", "....rrrr...."],
  sus: ["............", "wwwwwwwwwwww", "wrwwwwwwwwrw", "wwrwwwwwwrww", "wwwrwwwwrwww", "wwwwrrrrwwww", "wwwwwwwwwwww", "wwwwwwwwwwww", "aaaaaaaaaaaa"],
  sudoku: ["yyyyyyyyyyyyy", "y.c.y...y.g.y", "y...y.m.y...y", "y.r.y...y...y", "yyyyyyyyyyyyy", "y...y.g.y.c.y", "y.m.y...y...y", "y...y.r.y.g.y", "yyyyyyyyyyyyy", "y.g.y...y.m.y", "y...y.c.y...y", "y.y.y...y.r.y", "yyyyyyyyyyyyy"],
  pack: ["....yyyy....", "...yy..yy...", "bbbbbyybbbbb", "bwwwwyywwwwb", "bwwwwyywwwwb", "bbbbbyybbbbb", "bmmmmyymmmmb", "bmmmmyymmmmb", "bmmmmyymmmmb", "bbbbbyybbbbb"],
  folder: ["............", "yyyyy.......", "yyyyyyyyyyyy", "yaaaaaaaaaay", "yaaaaaaaaaay", "yaaaaaaaaaay", "yaaaaaaaaaay", "yyyyyyyyyyyy"],
  lan: ["cccc....cccc", "cggc....cggc", "cggc....cggc", "cccc....cccc", ".y........y.", ".yyyyyyyyyy.", ".....yy.....", "....cccc....", "....cggc....", "....cggc....", "....cccc...."],
  board: ["....cccc....", "....cwwc....", "yyyycwwcmmmm", "ywwyccccmwwm", "yyyyaaaammmm", "aaaaaaaaaaaa"],
  worm: ["............", ".gggg..ggg..", "gwkggg.gggg.", "gggggggggggg", ".gggg.ggggg.", "............"],
  eye: ["............", "...rrrrrr...", ".rrwwwwwwrr.", "rrwwwkkwwwrr", ".rrwwwwwwrr.", "...rrrrrr...", "............"],
  lock: ["....cccc....", "...c....c...", "...c....c...", "..cccccccc..", "..cwwwwwwc..", "..cwwkkwwc..", "..cwwkkwwc..", "..cccccccc.."],
  wall: ["yyyyyyyyyyyy", "yyy..rr..yyy", "yy.rrrrrr.yy", "yyy.rrrr.yyy", "yyyy.rr.yyyy", "yyyyyyyyyyyy"],
  radar: ["....gggg....", "..gg....gg..", ".g...yy...g.", ".g..yy....g.", "gg.yy.....gg", ".g.y......g.", ".g........g.", ".g....c...g.", "..gg....gg..", "....gggg....", "......g.....", ".....ggg...."],
};
const art = (k, w) => px(ART[k], w);

// ---------- shared bits ----------

let todayAt = 0, todayP = null;
// /api/today, cached for a minute so the desktop and the game window share one request.
function today(fresh) {
  if (!fresh && todayP && Date.now() - todayAt < 60000) return todayP;
  todayAt = Date.now();
  return (todayP = fetch("/api/today").then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((t) => (applyToday(t), t)).catch((e) => { todayP = null; throw e; }));
}
let crowd = 0; // today's player count, for CROWD checks
let live = { last: null, at: 0, next: null, marks: [] }; // the latest /api/today extras: the deep-hit blip, tomorrow's teaser, the map's crowd marks
function setPlayers(n) {
  crowd = n;
  paintLive();
}
function applyToday(t) {
  live = { last: t.last ?? null, at: Date.now(), next: t.next ?? null, marks: t.marks ?? [] };
  setPlayers(t.players);
}
// Taskbar: the blip while it is fresh (a blinking dot), else the player count or "today's run is live"; and the next-run clock with tomorrow's teaser.
function paintLive() {
  const b = liveText(live.last, live.at, Date.now());
  const t = b.blink ? b.text : crowd >= CROWD ? `${plural(crowd, "player", "players")} ran today` : b.text;
  const key = (b.blink ? "*" : "") + t; // rewrite only on change, so the dot's blink is not restarted every second
  document.querySelectorAll("[data-players]").forEach((e) => {
    if (e.dataset.k === key) return;
    e.dataset.k = key;
    e.replaceChildren(...(b.blink ? [el("i", "dot"), t] : [t]));
  });
  document.querySelectorAll("[data-next]").forEach((e) => (e.textContent = nextRunText(Date.now(), live.next)));
}

let cfgP = null;
const config = () => (cfgP ??= fetch("/api/config").then((r) => r.json()).catch(() => ({ paywall: true, payUnlock: null, payGift: null, payTip: null, contact: null })));

// A link that opens in a new tab. `rel` "sponsored noopener" for affiliate links.
function ext(text, href, rel = "noopener") {
  const a = el("a", "", text);
  a.href = href; a.target = "_blank"; a.rel = rel;
  return a;
}
// One quiet "gift the unlock to a friend ($5)" line, only when the gift link is set.
const giftLine = (c) => (typeof c.payGift === "string" && c.payGift.startsWith("https://") ? el("p", "note").appendChild(ext("gift the unlock to a friend ($5)", c.payGift)).parentNode : null);

// ---------- the one paid unlock: $5 once. The Worker knows which devices paid; the page only asks. ----------
const get = (path) => fetch(path, { signal: AbortSignal.timeout(8000) });
// Usage counter for the owner (share, unlock, buy): once per device and day on the server. keepalive survives leaving the page.
const ev = (kind) => { fetch("/api/ev", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ device, kind }) }).catch(() => {}); };
const postJSON = (path, body) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device, ...body }), signal: AbortSignal.timeout(8000) });
// "zd:unlocked" fires on this document when this device gets unlocked (a purchase or a restore): locked windows reload themselves.
const onUnlocked = (fn) => { document.addEventListener("zd:unlocked", fn); return () => document.removeEventListener("zd:unlocked", fn); };
// A short card for a locked surface; its button opens the unlock window.
function lockCard(text) {
  const c = el("div", "card");
  c.append(el("p", "", text));
  const b = el("button", "", "unlock everything \u00b7 $5");
  b.type = "button";
  b.onclick = () => { ev("unlock"); openWin("unlock"); };
  c.append(b);
  return c;
}

// ---------- window manager ----------
let z = 10;
const raise = (w) => {
  document.querySelectorAll(".win").forEach((x) => x.classList.toggle("on", x === w));
  w.style.zIndex = ++z;
  history.replaceState(null, "", "#" + w.dataset.app);
};

// `section` (optional) is an element id inside the window to scroll to, e.g. openWin("help", "privacy").
function openWin(id, section) {
  const app = APPS.find((a) => a.id === id);
  if (!app) return;
  document.getElementById("wins").hidden = false;
  const old = document.querySelector(`.win[data-app="${id}"]`);
  if (old) {
    old.style.left = Math.min(parseFloat(old.style.left), innerWidth - 60) + "px"; // a window dragged off a narrowed screen comes back
    old.style.top = Math.min(parseFloat(old.style.top), innerHeight - 68) + "px";
    raise(old);
    old.focus();
    old.querySelector("#" + section)?.scrollIntoView();
    return old;
  }
  const w = el("section", "win");
  w.dataset.app = id;
  w.tabIndex = -1;
  w.setAttribute("aria-labelledby", "t-" + id);
  w.innerHTML = `<header class="title"><h2 id="t-${id}"></h2><span><button type="button" class="mx" aria-label="maximise">\u25a1</button><button type="button" class="x">x</button></span></header><div class="wbody"></div>`;
  w.querySelector("h2").textContent = app.file ?? app.name;
  const x = w.querySelector(".x");
  x.setAttribute("aria-label", "close " + app.name);
  const n = document.querySelectorAll(".win").length % 6;
  document.getElementById("wins").append(w);
  const minL = Math.max(0, ...[...document.querySelectorAll(".ico")].map((b) => b.getBoundingClientRect().right)) + 8; // never cover the icons
  w.style.left = Math.max(minL, Math.min(minL + n * 28, innerWidth - w.offsetWidth - 8)) + "px";
  w.style.top = Math.min(16 + n * 28, Math.max(0, innerHeight - 200)) + "px";
  w.style.setProperty("--top", w.style.top);

  // Drag by the title bar with pointer capture: the move events keep coming even when the pointer leaves the bar.
  const head = w.querySelector(".title");
  let ox = 0, oy = 0;
  head.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    const r = w.getBoundingClientRect();
    ox = e.clientX - r.left;
    oy = e.clientY - r.top;
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", (e) => {
    if (!head.hasPointerCapture(e.pointerId)) return;
    w.style.left = Math.min(Math.max(e.clientX - ox, 60 - w.offsetWidth), innerWidth - 60) + "px";
    w.style.top = Math.min(Math.max(e.clientY - oy, 0), innerHeight - 28 - 40) + "px";
  });
  // Resizing is native CSS (resize: both, the bottom-right corner). The square button or a double-click on the title maximises.
  const max = () => w.classList.toggle("max");
  w.querySelector(".mx").addEventListener("click", max);
  head.addEventListener("dblclick", (e) => e.target.closest("button") || max());
  w.addEventListener("pointerdown", () => raise(w), true);
  w.addEventListener("focusin", () => w.classList.contains("on") || raise(w)); // keyboard focus must land on a visible window

  // Closing removes the DOM; the app's stop function (timers) runs first. Focus goes back to the button that opened the window.
  const opener = document.activeElement;
  const stop = app.build(w.querySelector(".wbody"));
  x.addEventListener("click", () => {
    stop?.();
    w.remove();
    const top = [...document.querySelectorAll(".win")].sort((a, b) => a.style.zIndex - b.style.zIndex).pop();
    if (top) { raise(top); if (opener && opener !== document.body && opener.isConnected) opener.focus(); else top.focus(); }
    else { history.replaceState(null, "", location.pathname + location.search); document.querySelector(`.ico[data-app="${app.id}"]`)?.focus(); }
  });
  raise(w);
  w.focus({ preventScroll: true });
  w.querySelector("#" + section)?.scrollIntoView();
  return w;
}

// ---------- boot screen (once per session, skippable, never under reduced motion) ----------
function bootScreen() {
  if (reduced || location.hash.startsWith("#join=")) return; // a join link goes straight to the room
  let seen = false;
  try { seen = !!sessionStorage.getItem("zd:boot"); sessionStorage.setItem("zd:boot", "1"); } catch { /* shows every load */ }
  if (seen) return;
  const b = el("div", "boot");
  b.setAttribute("role", "dialog");
  b.setAttribute("aria-label", "Zero Daily boot");
  const lines = ["ZERO DAILY BIOS 0.1", "mounting /dev/bugs ........ ok", "7 prompts, 25 s each: rare answer = deeper ring", "ring -3 ................... one in a bugillion"];
  b.innerHTML = `<div class="pcol">${art("bug", 72)}<pre>${lines.map((l, i) => `<span style="--i:${i}">${l}</span>`).join("\n")}</pre><button type="button">login</button></div>`;
  const off = (e) => {
    if (e?.type === "keydown") e.preventDefault();
    // Closing the boot screen never starts a prompt: the clock starts only on the game's own "start prompt" button.
    b.remove();
    document.removeEventListener("keydown", off, true);
  };
  b.addEventListener("mousedown", (e) => e.preventDefault()); // a click must not drag focus to <body>
  b.addEventListener("click", off);
  document.addEventListener("keydown", off, true);
  document.body.append(b);
}

// ---------- Bugillion: today's daily, or with `pack` ({id, name, back}) one pack's run in the Packs window ----------
function bugillion(body, pack) {
  body.innerHTML = `<div class="gbody">
  <div class="main">
    <div class="top"><span class="mascot"></span><div><p class="hud" id="hud">booting...</p><p class="pl" data-players></p></div></div>
    <div id="play" hidden>
      <div class="pips" id="pips" aria-hidden="true"></div>
      <p class="prompt" id="prompt"></p>
      <p class="plain" id="plain" hidden></p>
      <p class="pby" id="pby" hidden></p>
      <form id="f" autocomplete="off">
        <span class="ps" aria-hidden="true">&gt;</span>
        <input id="g" type="text" aria-labelledby="prompt" aria-describedby="plain" maxlength="100" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go">
        <p class="nomatch" id="nomatch" role="alert"></p>
        <button type="submit" id="enter">enter</button>
        <button type="button" id="skip">skip</button>
      </form>
      <div class="timer" id="timer"><div class="bar" aria-hidden="true"><i id="fill"></i></div><span id="secs" aria-hidden="true">25</span></div>
      <div id="gate" hidden><button type="button" id="go">start prompt</button></div>
      <div class="card" id="card" hidden>
        <p class="cname" id="cname"></p>
        <p class="cpts" id="cpts"></p>
        <div id="mmbox"></div>
        <p class="hnote" id="chp" hidden></p>
        <p class="credit" id="ccr" hidden></p>
        <p id="cblurb"></p>
        <p class="esc" id="cesc" hidden>privilege escalated</p>
        <button type="button" id="next">next prompt</button>
        <div class="could" id="could" aria-live="polite"></div>
      </div>
    </div>
    <div id="end" hidden></div>
    <div class="ad" id="ad" hidden></div>
    <div class="log" id="log" role="log" aria-live="polite" aria-label="Results"></div>
  </div>
  <ol class="rings" id="rings" aria-label="Ring depth">
    <li data-t="0">user</li><li data-t="1">root</li><li data-t="2">ring 0</li><li data-t="3">ring -1</li><li data-t="4">ring -2</li><li data-t="5">ring -3</li>
  </ol>
</div>`;
  // Scoped to this window's DOM: after close the callbacks still find (detached) nodes, never null.
  const $ = (id) => body.querySelector("#" + id);
  body.querySelector(".mascot").innerHTML = art("bug", 40);
  if (pack) body.querySelector("[data-players]").remove(); // that line is about today's daily

  let day, num, prompts, P, packPlayers = 0;
  const title = () => (pack ? `pack: ${pack.name}` : `Bugillion #${num}`);
  let locked = false, busy = false, tick = 0, diveT = 0, ptsT = 0, warned = 0, stopped = false, stopResults = null;
  let map = null, afterPanic = null; // the memory map on the result card; a 0day's move waits for the panic screen to close
  // The latest locked result on the map: from the score before it to the score with it.
  function walk(r, animate) {
    if (map?.number !== num) { map?.stop(); map = memMap({ number: num, beep }); $("mmbox").replaceChildren(map.root); }
    map.setMarks(pack ? [] : live.marks);
    const t = barOf(r), move = { ...memStops(P.res.map(barOf), prompts.length).at(-1), t, blurb: r.blurb };
    const go = () => map.play(move, animate && !reduced);
    afterPanic = null;
    if (t === 5 && animate && !reduced) { map.reset(move.from); afterPanic = go; } // wait at the start
    else go();
  }
  const win = body.closest(".win");
  const score = () => P.res.reduce((sum, r) => sum + pointsFor(barOf(r)), 0); // a miss is null: 0 points
  const hud = (i) => `${title()}  |  prompt ${i}/${prompts.length}  |  ${score()} pts`;
  // One pip per prompt: the ring-coloured bar glyph per locked prompt, a dot for a miss, the next one outlined.
  function pips() {
    const box = $("pips");
    box.replaceChildren(...prompts.map((_, k) => {
      const r = P.res[k];
      return el("span", "pip" + (r ? (r.miss ? " miss" : r.honeypot ? " honey" : " c" + r.tier) : k === P.res.length ? " now" : ""), r ? barChar(barOf(r)) : "");
    }));
  }
  const persist = () => save("zd:" + day, JSON.stringify(P));

  function log(text, cls, more) {
    const l = $("log"), p = el("p", cls, text);
    if (more) p.append(" ", el("span", "sr", more));
    l.append(p);
    while (l.children.length > 6) l.firstChild.remove();
  }
  // data-trail marks the cells the marker passed, so the drop reads as a drop even in the phone's single row.
  const setRing = (tier) => $("rings").querySelectorAll("li").forEach((li) => { li.toggleAttribute("data-on", Number(li.dataset.t) === tier); li.toggleAttribute("data-trail", tier != null && Number(li.dataset.t) < tier); });

  // The line under the prompt text when a player filed it. null hides it (the start gate shows no prompt).
  function promptBy(p) {
    $("pby").hidden = !p?.credit;
    $("pby").textContent = p?.credit ? promptByLine(p.credit) : "";
  }

  // The plain-words line, while the clock runs only. null hides it.
  function plainLine(p) {
    $("plain").hidden = !p?.plain;
    $("plain").textContent = p?.plain ?? "";
  }

  // Which part of the window shows: gate (press start), run (clock going), card (result), end.
  function view(m) {
    $("end").hidden = m !== "end";
    body.querySelector(".gbody").classList.toggle("done", m === "end"); // the results take the whole window
    $("play").hidden = m === "end";
    $("gate").hidden = m !== "gate";
    $("f").hidden = m !== "run";
    $("timer").hidden = m !== "run";
    $("card").hidden = m !== "card";
  }

  function readProgress() {
    try {
      const p = JSON.parse(load("zd:" + day));
      if (p && Array.isArray(p.res) && p.res.length <= prompts.length) { p.txt = p.txt && typeof p.txt === "object" ? p.txt : {}; return p; }
    } catch { /* fresh game */ }
    return { res: [], start: null, txt: {} };
  }

  // A pack is behind the unlock: a device that lost it gets the lock card in place of the game.
  function lockedPack() {
    clearInterval(tick);
    clearHot();
    body.replaceChildren(el("div", "pad"));
    body.firstChild.append(lockCard(`${pack.name} is in the one-time unlock.`));
  }

  async function start(fresh) {
    try {
      if (pack) {
        const r = await get(`/api/pack?pack=${pack.id}&device=${device}`);
        if (stopped) return;
        if (r.status === 402) return lockedPack();
        if (!r.ok) throw new Error(r.status);
        const t = await r.json();
        // `day` is the progress key ("zd:pack:<id>"); the memory map's layout number is 0 for every pack.
        [day, num, prompts, packPlayers] = [`pack:${pack.id}`, 0, t.prompts, t.players];
      } else {
        const t = await today(fresh);
        ({ day, number: num, prompts } = t);
        setPlayers(t.players);
      }
    } catch {
      $("hud").textContent = "boot failed. close and reopen to retry.";
      return;
    }
    if (stopped) return;
    P = readProgress();
    const i = P.res.length;
    if (i >= prompts.length) return showEnd();
    if (P.card && i > 0) return showCard(P.res[i - 1]); // reload on a result card: show it again, don't start the next clock
    if (P.start) return render(); // a clock was running: resume it, the reload doesn't reset it
    // Fresh load: the 25 s clock starts on a key or tap, so a link opened in a background tab burns nothing.
    gate(i);
  }

  // The start screen: no prompt text yet, the clock starts when the player presses start.
  function gate(i, note) {
    clearInterval(tick);
    view("gate");
    setRing(null);
    $("hud").textContent = hud(i + 1);
    pips();
    promptBy(null);
    plainLine(null);
    $("prompt").textContent = note ?? `Prompt ${i + 1} of ${prompts.length}. You get 25 seconds once you press start.`;
    $("go").disabled = false;
    $("go").textContent = `start prompt ${i + 1}`;
    $("go").focus();
  }

  // The text of prompt i. A pack has it in its list. The daily's text comes only from the server, kept in the saved progress.
  const info = (i) => (pack ? prompts[i] : P.txt[prompts[i].id] ?? {});

  // POST /api/start: the server starts this device's clock for prompt i and sends the text. Null when it cannot be reached.
  async function fetchStart(i, again) {
    try {
      const r = await postJSON("/api/start", { day, promptId: prompts[i].id });
      if (r.status === 400) return { gone: true }; // the UTC day rolled over
      // 409: an earlier miss never reached the server (offline, or the next prompt raced it). Lock those misses, then ask once more.
      if (r.status === 409 && !again) {
        await Promise.all(P.res.map((x, j) => (x.miss ? postJSON("/api/answer", { day, promptId: prompts[j].id, miss: true }).catch(() => {}) : null)));
        return fetchStart(i, true);
      }
      if (!r.ok) return null;
      const s = await r.json();
      P.txt[s.id] = { text: s.text, plain: s.plain, credit: s.credit };
      return s;
    } catch { return null; }
  }

  async function render() {
    clearInterval(tick);
    clearInterval(diveT);
    map?.stop();
    afterPanic = null;
    const i = P.res.length;
    if (i >= prompts.length) return showEnd();
    if (!pack) {
      // The server's clock: its reply carries the time left, so this page needs no matching clock. A reload on a running prompt asks again.
      $("go").disabled = true;
      if (!P.start) { view("gate"); $("prompt").textContent = "starting..."; }
      const sent = Date.now(), s = await fetchStart(i);
      if (stopped || P.res.length !== i) return;
      if (s?.gone) { log("a new day is up. loading it.", "bad"); return start(true); }
      // A fresh clock counts from when the request left, so the round trip comes off the page's 25 s, not the server's 5 s slack.
      if (s) P.start = Math.min(sent, Date.now() - (LIMIT - s.left));
      else if (!(P.start && P.txt[prompts[i].id])) return gate(i, "could not start the prompt. check your connection, then press start again."); // offline resume keeps the local clock
    }
    view("run");
    $("hud").textContent = hud(i + 1);
    pips();
    clearHot();
    $("nomatch").textContent = ""; $("g").classList.remove("shake", "flash");
    $("prompt").textContent = info(i).text;
    // The daily window can be open too, with the same ids: name the pack's input directly.
    if (pack) { $("g").removeAttribute("aria-labelledby"); $("g").removeAttribute("aria-describedby"); $("g").setAttribute("aria-label", [info(i).text, info(i).plain].filter(Boolean).join(". ")); }
    plainLine(info(i));
    promptBy(info(i));
    setRing(null);
    P.card = false;
    if (!P.start) P.start = Date.now();
    persist();
    locked = false;
    warned = 0;
    $("g").value = "";
    $("g").focus();
    tick = setInterval(frame, 100);
    frame();
  }

  function frame() {
    if (stopped || locked || !P.start) return;
    const left = LIMIT - (Date.now() - P.start);
    // An answer in flight when the clock runs out still counts: the submit handler ends the prompt.
    if (left <= 0) { if (!busy) finish({ miss: true }); return; }
    $("fill").style.width = (left / LIMIT) * 100 + "%";
    $("fill").parentElement.className = "bar" + (left < 5000 ? " low" : left < 10000 ? " mid" : "");
    const sec = Math.ceil(left / 1000);
    if (left < 5000 && $("secs").textContent !== String(sec)) beep(880, 30, 0.02); // soft tick once a second
    $("secs").textContent = sec;
    // Last 5 s: bigger seconds that pulse once a second (CSS) and a red window border.
    win?.classList.toggle("hot", left < 5000);
    $("secs").classList.toggle("hot", left < 5000);
    // Screen readers can't see the bar: say the time left twice.
    if (left < 10000 && warned < 1) { warned = 1; log("10 seconds left."); }
    if (left < 5000 && warned < 2) { warned = 2; log("5 seconds left.", "bad"); }
  }

  function clearHot() { win?.classList.remove("hot"); $("secs").classList.remove("hot"); }

  // animate: count +N up while the ring marker drops (150 ms a ring); a reload on the card just shows it.
  function showCard(r, animate) {
    clearInterval(tick);
    clearInterval(ptsT);
    clearHot();
    view("card");
    const miss = r.miss;
    $("hud").textContent = hud(P.res.length);
    pips();
    const ci = P.res.length - 1;
    $("prompt").textContent = info(ci).text ?? "";
    promptBy(info(ci));
    plainLine(null);
    // A save from before the server timer has no text: this prompt is locked, so the server sends it again.
    if (!pack && !info(ci).text) fetchStart(ci).then((s) => { if (s?.text && !stopped && P.res.length - 1 === ci) { persist(); $("prompt").textContent = s.text; promptBy(info(ci)); } });
    const pts = pointsFor(barOf(r));
    const cp = $("cpts");
    cp.hidden = miss;
    cp.dataset.t = miss ? "" : r.tier;
    cp.textContent = miss ? "" : `+${animate && !reduced ? 0 : pts}`;
    if (animate && !reduced && pts) {
      const steps = Math.max(1, r.tier) * 3, t0 = Date.now(), ms = Math.max(1, r.tier) * 150;
      ptsT = setInterval(() => { const f = Math.min(1, (Date.now() - t0) / ms); cp.textContent = `+${Math.round(pts * f)}`; if (f >= 1) clearInterval(ptsT); }, ms / steps);
    }
    $("cesc").hidden = !(r.tier === 3 || r.tier === 4); // ring -1 / -2; ring -3 keeps its panic screen
    $("cname").dataset.t = miss ? "miss" : r.tier;
    $("cname").textContent = miss ? "no answer locked" : `${r.name}  ::  ${r.ringLabel}${r.tier === 5 ? "  (0day)" : ""}`;
    $("chp").hidden = !r.honeypot;
    $("chp").textContent = r.honeypot ? `${HONEY_MARK} honeypot: ${HONEY_NOTE}` : "";
    $("ccr").hidden = !r.credit;
    $("ccr").textContent = r.credit ? creditLine(r.credit) : "";
    $("cblurb").textContent = miss ? (r.skip ? "Skipped." : "Time ran out on this one.") : r.blurb + (r.share != null && (pack ? packPlayers : crowd) >= CROWD ? ` ${Math.round(r.share * 100)}% of players gave this answer.` : "");
    $("next").textContent = P.res.length >= prompts.length ? "finish" : "next prompt";
    $("next").disabled = false;
    $("could").replaceChildren(...couldNodes(r.could));
    setRing(miss || r.honeypot ? null : r.tier); // a honeypot reaches no ring
    walk(r, animate);
    $("next").focus();
  }

  const where = () => (pack ? { pack: pack.id } : { day }); // what an answer is for

  // Locks the miss on the server. The reply that locks it carries examples; they are kept for a reload on this card.
  async function sendMiss(r, promptId) {
    try {
      const res = await postJSON("/api/answer", { ...where(), promptId, miss: true });
      const { could } = await res.json();
      if (!could || stopped || !P.res.includes(r)) return;
      r.could = could;
      persist();
      if (P.card && P.res.at(-1) === r) $("could").replaceChildren(...couldNodes(could));
    } catch { /* the results screen sends any that fail again */ }
  }

  function finish(r) {
    if (locked || stopped) return;
    locked = true;
    clearInterval(tick);
    // A miss keeps the prompt's rejected attempts (the results screen offers them as 0-days).
    if (r.miss && P.rej?.length) r.rejected = P.rej;
    delete P.rej;
    P.res.push(r);
    P.start = null;
    P.card = true;
    persist();
    showCard(r, true);
    if (r.miss && !r.could) sendMiss(r, prompts[P.res.length - 1].id);
    const move = memStops(P.res.map(barOf), prompts.length).at(-1), ev = memEvent(barOf(r)).text;
    const moved = [ev && `${ev}.`, wraps(move.from, move.to) && `${WRAP_TEXT}.`].filter(Boolean).join(" ");
    const { line, more } = logText(r, moved);
    log(line, r.miss ? "bad" : "ok", more);
    if (!r.miss && !r.honeypot) dive(r.tier);
  }

  // Steps the highlight down one ring every 150 ms: a slow step, not a flash.
  function dive(tier) {
    clearInterval(diveT);
    if (tier === 5) { $("next").disabled = true; $("next").blur(); } // the panic gives it back, so the key that dismisses it can't skip the card
    if (tier === 5) { CHORD_HZ.forEach((hz) => beep(hz, 600)); buzz([200, 60, 300]); }
    if (reduced || tier === 0) { if (tier === 5) panic(); return; }
    let n = 0;
    setRing(0);
    diveT = setInterval(() => {
      setRing(++n);
      if (tier < 5) { beep(blipHz(n), 70); buzz(25); } // a 0day gets the chord instead
      if (n >= tier) clearInterval(diveT);
    }, 150);
    if (tier === 5) setTimeout(() => !stopped && panic(), tier * 150 + 200); // after the marker lands on ring -3
    if (tier === 3 || tier === 4) setTimeout(() => { // a 2-frame glitch as the marker lands
      if (stopped || !win) return;
      win.classList.remove("glitch"); void win.offsetWidth; win.classList.add("glitch");
    }, tier * 150);
  }

  function panic() {
    const p = document.getElementById("panic");
    p.hidden = false;
    const off = (e) => {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      p.hidden = true;
      document.removeEventListener("keydown", off, true);
      clearTimeout(t);
      $("next").disabled = false;
      setTimeout(() => $("next").focus(), 0); // after this key's own default action
      afterPanic?.();
      afterPanic = null;
    };
    const t = setTimeout(off, 3200);
    p.addEventListener("click", () => off(), { once: true });
    document.addEventListener("keydown", off, true);
  }

  let sug = null; // {idx, text}: the near miss the server last suggested a correction for
  let edit = 0;
  $("f").addEventListener("submit", async (e) => {
    e.preventDefault();
    const guess = $("g").value.trim();
    if (!guess || locked || busy) return;
    busy = true;
    $("f").classList.add("busy"); // dim the input, button reads exec...
    $("enter").textContent = "exec...";
    $("nomatch").textContent = "";
    const idx = P.res.length;
    const submittedEdit = edit;
    try {
      // The same text sent again after a "did you mean" is the confirm.
      const confirm = sug?.idx === idx && sug.text === guess;
      const r = await postJSON("/api/answer", { ...where(), promptId: prompts[idx].id, guess, ...(confirm && { confirm: true }) });
      // 400 means the UTC day rolled over (or the prompt is gone): load the new day.
      if (pack && r.status === 402) return lockedPack();
      if (!pack && r.status === 400) { log("a new day is up. loading it.", "bad"); await start(true); return; }
      if (!r.ok) throw new Error(r.status);
      const a = await r.json();
      if (typeof a.players === "number") pack ? (packPlayers = a.players) : setPlayers(a.players);
      if (stopped || locked || idx !== P.res.length) return;
      if (a.valid) return finish(a);
      if (a.miss) return finish({ miss: true, could: a.could }); // the server's clock ran out: the prompt is locked as a miss
      if (a.suggest) { // a near miss: nothing locked, nothing logged, the clock keeps running
        if (submittedEdit !== edit) return;
        sug = { idx, text: guess };
        $("nomatch").textContent = `"${guess}" → ${a.suggest}? enter again to lock · or edit`;
        $("g").focus();
        return;
      }
      sug = null;
      // Not on the list: nothing is revealed or locked and the clock keeps running. A red line right under the input
      // (the log can sit off screen on a phone) and one red flash of the border.
      P.rej = keepRejected(P.rej, guess);
      persist();
      $("nomatch").textContent = a.broad ? "too broad: that fits several. name one." : "permission denied. try again.";
      if (!reduced) { $("g").classList.remove("shake", "flash"); void $("g").offsetWidth; $("g").classList.add("shake", "flash"); }
      $("g").focus();
      $("g").select();
    } catch {
      log("network error. try again.", "bad");
    } finally {
      busy = false;
      $("f").classList.remove("busy");
      $("enter").textContent = "enter";
      frame(); // a clock that ran out during the request closes the prompt now
    }
  });
  $("enter").addEventListener("mousedown", (e) => e.preventDefault()); // tapping enter keeps the input focused (and a phone keyboard up)
  $("skip").addEventListener("click", () => { if (!busy) finish({ miss: true, skip: true }); });
  $("g").addEventListener("input", () => { edit++; sug = null; $("nomatch").textContent = ""; $("g").classList.remove("shake", "flash"); });
  $("next").addEventListener("click", render);
  $("go").addEventListener("click", render);

  function showEnd() {
    clearInterval(tick);
    clearInterval(diveT);
    view("end");
    $("hud").textContent = `${title()}  |  complete`;
    stopResults?.();
    stopResults = renderResults($("end"), {
      day, num, pack, device, load, save, post: postJSON, open: openWin, beep,
      restart: () => start(true), // the UTC day rolled over: start() reloads today and switches the view
      // The server's locked results replaced this browser's copy: keep the corrected ones so the next load agrees.
      fix: (mines) => {
        mines.forEach((m, i) => { P.res[i] = m ? { ...P.res[i], valid: true, miss: false, name: m.name, tier: m.tier, ringLabel: m.ringLabel, honeypot: !!m.honeypot, credit: m.credit } : { miss: true, rejected: P.res[i]?.rejected }; });
        persist();
      },
      lookup: (name) => openRefs(name),
      tiers: P.res.map(barOf),
      // Missed prompts with a rejected attempt: the results screen offers each as a 0-day.
      claims: pack ? [] : prompts.flatMap((p, i) => (P.res[i].miss && P.res[i].rejected?.length && info(i).text ? [{ id: p.id, text: info(i).text, attempts: P.res[i].rejected }] : [])),
      missed: prompts.filter((_, i) => P.res[i].miss).map((p) => p.id),
    });
    body.scrollTop = 0;
    // "finish" had focus and is now hidden: put focus on the score, not <body>.
    if (!body.contains(document.activeElement)) $("end").querySelector(".rhead").focus({ preventScroll: true });
  }

  start();
  return () => { stopped = true; map?.stop(); clearInterval(tick); clearInterval(diveT); clearInterval(ptsT); clearHot(); stopResults?.(); };
}

// Opens refs.exe searching this answer. Only called once the prompt clock has stopped.
function openRefs(name) {
  const q = String(name ?? "").trim().slice(0, 80);
  const w = openWin("refs");
  if (q) w?.dispatchEvent(new CustomEvent("zd:refs", { detail: q }));
}

function lookRef(name) {
  if (typeof name !== "string" || !name.trim()) return null;
  const b = el("button", "link", "look it up on ref-radar");
  b.type = "button";
  b.onclick = () => openRefs(name);
  return b;
}

// "you could have said:" under a missed prompt; nothing when the reply carried no examples.
// The card is hidden while the clock runs (view "run"), so this link never shows on a live prompt.
function couldNodes(could) {
  if (!Array.isArray(could) || !could.length) return [];
  const ul = el("ul");
  for (const c of could) {
    const li = el("li");
    li.append(el("b", "", c.name), ` ${c.blurb}`);
    const look = lookRef(c.name);
    if (look) li.append(look);
    ul.append(li);
  }
  return [el("p", "", "you could have said:"), ul];
}

// ---------- Unlimited: practice on finished days. Nothing is counted; progress stays in this browser. ----------
function unlimited(body) {
  body.innerHTML = `<div class="pad"><p class="hud">Unlimited: practice on past days. No clock. Nothing is counted.</p><div class="u"></div></div>`;
  const u = body.querySelector(".u");
  let off = false;
  const msg = (t) => u.replaceChildren(el("p", "", t));
  const prog = () => { try { return JSON.parse(load("zd:practice")) || {}; } catch { return {}; } };
  const mark = (day, pid, tier) => { const p = prog(); (p[day] ??= {})[pid] = tier; save("zd:practice", JSON.stringify(p)); };
  const lockedMsg = () => u.replaceChildren(lockCard("Unlimited, the archive and every past core dump come with the one-time unlock."));

  async function pick() {
    msg("loading days...");
    let days;
    try {
      const r = await get("/api/archive?device=" + device);
      if (!r.ok) throw new Error(r.status);
      ({ days } = await r.json());
    } catch { return msg("could not load the archive. close and reopen to retry."); }
    if (off) return;
    if (!days.length) return msg("No finished days yet. The first one opens at the next UTC midnight.");
    if (days.every((d) => d.locked)) return lockedMsg();
    const pr = prog();
    u.innerHTML = `<form class="upick"><label>day <select></select></label><button type="submit">play</button><button type="button" class="rnd">random day</button></form><p class="note"></p>`;
    const sel = u.querySelector("select");
    const lk = days.some((d) => d.locked); // the free day shows as open for everyone: say "free" only to a locked device
    for (const d of days) {
      const done = Object.values(pr[d.day] ?? {}).length;
      const o = el("option", "", `#${d.number}  ${d.day}${d.locked ? "  (locked)" : (d.free && lk ? "  (free today)" : "") + (done ? `  (${done} answered)` : "")}`);
      o.value = d.day;
      o.disabled = d.locked;
      sel.append(o);
    }
    const free = days.find((d) => d.free);
    u.querySelector(".note").textContent = (free && lk ? `free run today: #${free.number}. ` : "") + "Your practice progress is saved in this browser only.";
    u.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); if (sel.value) play(sel.value); });
    u.querySelector(".rnd").addEventListener("click", () => {
      const open = days.filter((d) => !d.locked);
      if (open.length) play(open[Math.floor(Math.random() * open.length)].day);
    });
    sel.focus();
  }

  async function play(day) {
    msg(`loading ${day}...`);
    let d;
    try {
      const r = await get(`/api/archive?day=${encodeURIComponent(day)}&device=${device}`);
      if (r.status === 402) return lockedMsg();
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
    } catch { return msg("could not load that day."); }
    let i = 0;
    const tiers = [];
    const ask = () => {
      if (off) return;
      if (i >= d.prompts.length) return done();
      const p = d.prompts[i];
      u.innerHTML = `<p class="hud"></p><p class="prompt" id="up"></p><p class="plain" id="uplain" hidden></p><p class="pby" hidden></p><form class="uf" autocomplete="off"><span class="ps" aria-hidden="true">&gt;</span><input type="text" aria-labelledby="up" aria-describedby="uplain" maxlength="100" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go"><button type="submit">enter</button><button type="button" class="sk">skip</button></form><div class="card" hidden><p class="cname"></p><p class="hnote" hidden></p><p class="credit" hidden></p><p class="cb"></p><button type="button" class="nx"></button><div class="could" aria-live="polite"></div></div><div class="log" role="log" aria-live="polite"></div>`;
      const q = (s) => u.querySelector(s);
      q(".hud").textContent = `practice  |  #${d.number} ${d.day}  |  prompt ${i + 1}/${d.prompts.length}`;
      q(".prompt").textContent = p.text;
      q(".plain").hidden = !p.plain;
      q(".plain").textContent = p.plain ?? "";
      q(".pby").hidden = !p.credit;
      q(".pby").textContent = p.credit ? promptByLine(p.credit) : "";
      const inp = q("input");
      inp.focus();
      let busy = false;
      const next = () => { i++; ask(); };
      const nextButton = () => {
        q("form").hidden = true;
        q(".card").hidden = false;
        q(".nx").textContent = i + 1 >= d.prompts.length ? "finish" : "next prompt";
        q(".nx").onclick = next;
        q(".nx").focus();
      };
      q(".sk").onclick = async () => {
        if (busy) return;
        busy = true;
        let could;
        try { could = (await (await postJSON("/api/practice", { day, promptId: p.id, miss: true })).json()).could; } catch { /* offline: move on */ }
        if (off) return;
        tiers.push(null);
        if (!could) return next();
        q(".log").replaceChildren();
        q(".cname").dataset.t = "miss";
        q(".cname").textContent = "skipped";
        q(".cb").textContent = "";
        nextButton();
        q(".could").replaceChildren(...couldNodes(could));
      };
      let sug = null; // the near miss the server last suggested a correction for
      let edit = 0;
      inp.addEventListener("input", () => {
        edit++;
        if (sug !== null) q(".log").replaceChildren();
        sug = null;
      });
      q("form").addEventListener("submit", async (e) => {
        e.preventDefault();
        const guess = inp.value.trim();
        if (!guess || busy) return;
        const submittedEdit = edit;
        busy = true;
        try {
          const r = await postJSON("/api/practice", { day, promptId: p.id, guess, ...(sug === guess && { confirm: true }) });
          if (r.status === 402) return lockedMsg();
          if (!r.ok) throw new Error(r.status);
          const a = await r.json();
          if (off) return;
          sug = a.suggest && submittedEdit === edit ? guess : null;
          if (a.suggest) {
            if (sug === null) return;
            q(".log").replaceChildren(el("p", "bad", `"${guess}" → ${a.suggest}? enter again to lock · or edit`));
            return inp.focus();
          }
          if (!a.valid) {
            q(".log").replaceChildren(el("p", "bad", `no match: ${guess}. try again.`));
            if (!reduced) { inp.classList.remove("shake"); void inp.offsetWidth; inp.classList.add("shake"); }
            return inp.select();
          }
          mark(day, p.id, barOf(a));
          tiers.push(barOf(a));
          q(".log").replaceChildren();
          q(".cname").dataset.t = a.tier;
          q(".cname").textContent = `${a.name}  ::  ${a.ringLabel}${a.tier === 5 ? "  (0day)" : ""}`;
          q(".hnote").hidden = !a.honeypot;
          q(".hnote").textContent = a.honeypot ? `${HONEY_MARK} honeypot: ${HONEY_NOTE}` : "";
          q(".credit").hidden = !a.credit;
          q(".credit").textContent = a.credit ? creditLine(a.credit) : "";
          q(".cb").textContent = a.blurb;
          nextButton();
        } catch { q(".log").replaceChildren(el("p", "bad", "network error. try again.")); } finally { busy = false; }
      });
    };
    const done = () => {
      u.innerHTML = `<h3>practice done</h3><p class="sh"></p><button type="button">another day</button>`;
      u.querySelector(".sh").textContent = `#${d.number} ${d.day}  ${tiers.map(barChar).join("")}`;
      u.querySelector("button").onclick = pick;
      u.querySelector("button").focus();
    };
    ask();
  }
  pick();
  const unsub = onUnlocked(pick);
  return () => { off = true; unsub(); };
}

// ---------- yesterday.log: yesterday's reveal. Locked: the prompt texts and the player count stay as a teaser. ----------
function yesterday(body) {
  const day = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  body.innerHTML = `<div class="pad"><p class="hud"></p><div class="yl"><p>loading...</p></div></div>`;
  body.querySelector(".hud").textContent = `yesterday.log  |  ${day}`;
  const yl = body.querySelector(".yl");
  const players = (n) => el("p", "pl", n >= CROWD ? `${plural(n, "player", "players")} ran` : "");
  function load() {
    get(`/api/reveal?day=${day}&device=${device}`).then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (r.status === 402 && d.prompts) {
        yl.replaceChildren(players(d.players));
        for (const p of d.prompts) {
          yl.append(el("h3", "", p.text));
          if (p.credit) yl.append(el("p", "pby", promptByLine(p.credit)));
          if (p.gem) yl.append(gemLine(p.gem)); // prompt 1's 0day is free
        }
        return yl.append(lockCard("the other 6 are in the unlock \u00b7 $5 once, no ads, no subscription"));
      }
      if (!r.ok) return yl.replaceChildren(el("p", "", "No data yet. Yesterday's log is not on file, or that day is still live."));
      yl.replaceChildren(players(d.players));
      for (const p of d.prompts) {
        yl.append(el("h3", "", p.text));
        if (p.credit) yl.append(el("p", "pby", promptByLine(p.credit)));
        if (p.top.length) {
          const ol = el("ol");
          for (const t of p.top) {
            const li = el("li", "", d.players >= CROWD ? `${t.name}  ${Math.round(t.share * 100)}%` : t.name);
            if (t.credit) li.append(el("div", "credit", creditLine(t.credit)));
            if (t.honeypot) li.append(el("div", "hnote", `${HONEY_MARK} honeypot: ${HONEY_NOTE}`));
            ol.append(li);
          }
          yl.append(ol);
        } else yl.append(el("p", "note", "no answers logged"));
        if (p.gem) yl.append(gemLine(p.gem));
      }
    }).catch(() => yl.replaceChildren(el("p", "", "No data yet. Could not reach the log.")));
  }
  load();
  return onUnlocked(load);
}
const gemLine = (g) => el("p", "gem", `0day: ${g.name}.${g.credit ? ` ${creditLine(g.credit)}.` : ""} ${g.blurb}`);

// ---------- archive: every finished day's catch (the full answer lists). Behind the unlock. ----------
function archive(body) {
  body.innerHTML = `<div class="pad"><p class="hud">Archive: every finished day, with all its answers.</p><div class="ar"></div></div>`;
  const ar = body.querySelector(".ar");
  const msg = (t) => ar.replaceChildren(el("p", "", t));
  async function list() {
    msg("loading days...");
    try {
      const r = await get("/api/archive?device=" + device);
      if (!r.ok) throw new Error(r.status);
      const { days } = await r.json();
      if (!days.length) return msg("No finished days yet. The first one opens at the next UTC midnight.");
      ar.replaceChildren();
      if (days.every((d) => d.locked)) ar.append(lockCard("Every past day's answers are behind the one-time unlock."));
      const ul = el("ul", "dlist");
      for (const d of days) {
        const b = el("button", "", `#${d.number}  ${d.day}${d.locked ? "  (locked)" : ""}`);
        b.type = "button";
        b.onclick = () => open(d);
        const li = el("li");
        li.append(b);
        ul.append(li);
      }
      ar.append(ul);
    } catch { msg("could not load the archive. close and reopen to retry."); }
  }
  async function open(d) {
    msg(`loading ${d.day}...`);
    try {
      const r = await get(`/api/catch?day=${d.day}&device=${device}`);
      if (r.status === 402) { ar.replaceChildren(lockCard("Every past day's answers are behind the one-time unlock.")); return ar.append(back()); }
      if (!r.ok) throw new Error(r.status);
      const c = await r.json();
      ar.replaceChildren(el("p", "hud", `#${c.number}  ${c.day}` + (c.players >= CROWD ? `  |  ${plural(c.players, "player", "players")}` : "") + (c.finished ? `  |  you scored ${c.total}` : "")), catchSection(c), back());
    } catch { msg("could not load that day."); ar.append(back()); }
  }
  const back = () => { const b = el("button", "", "all days"); b.type = "button"; b.onclick = list; return b; };
  list();
  return onUnlocked(list);
}

// ---------- Packs: themed sets, in the one-time unlock. A pack with an id is built (data/packs/<id>.json); the rest are coming soon ----------
const PACKS = [
  { id: "classic-worms", name: "Classic Worms", art: "worm", pitch: "The worms that crawled the early internet, one dig at a time." },
  { name: "APT Files", art: "eye", pitch: "Long campaigns, group names and aliases, and the tools they leave behind." },
  { name: "Post-Quantum", art: "lock", pitch: "The new locks that replace the old ones before the big machines arrive." },
  { name: "Season 1: breach", art: "wall", pitch: "A story season. One made-up company, one bad night, seven rooms to dig through." },
];
// This browser's finished score for a pack, or null.
function packScore(id, count) {
  try {
    const res = JSON.parse(load("zd:pack:" + id))?.res;
    return res?.length === count ? res.reduce((sum, r) => sum + pointsFor(barOf(r)), 0) : null;
  } catch { return null; }
}
function packs(body) {
  let stopGame = null, shown = 0, off = false;
  async function list() {
    stopGame?.();
    stopGame = null;
    const mine = ++shown;
    body.innerHTML = `<div class="pad"><p class="hud">Packs: themed sets with their own rarity board.</p><p class="note">Every pack is included in the $5 unlock. The daily stays free.</p><div class="cards"></div><p class="note" role="status"></p></div>`;
    const cards = body.querySelector(".cards");
    const slots = PACKS.map((p) => {
      const c = el("div", "pcard");
      c.innerHTML = art(p.art, 56);
      const slot = el("div");
      slot.append(el("span", "tag", p.id ? "loading" : "coming soon"));
      c.append(el("h3", "", p.name), el("p", "", p.pitch), slot);
      cards.append(c);
      return [p, slot];
    });
    let built;
    try {
      const r = await get("/api/packs?device=" + device);
      if (!r.ok) throw new Error(r.status);
      built = (await r.json()).packs;
    } catch { built = null; }
    if (off || mine !== shown) return;
    if (!built) body.querySelector("[role=status]").textContent = "could not load the packs. close and reopen to retry.";
    for (const [p, slot] of slots) {
      if (!p.id) continue;
      const b = built?.find((x) => x.id === p.id);
      if (!b) { slot.replaceChildren(el("span", "tag", built ? "coming soon" : "offline")); continue; }
      slot.replaceChildren(el("p", "note", `${b.count} prompts`));
      if (b.locked) { slot.append(lockCard(`${p.name} is in the one-time unlock.`)); continue; }
      const score = packScore(p.id, b.count);
      if (score != null) slot.append(el("p", "stats", `your score: ${score}`));
      const go = el("button", "", score != null ? "results" : "play");
      go.type = "button";
      go.onclick = () => play(p);
      slot.append(go);
    }
  }
  function play(p) {
    shown++;
    body.innerHTML = `<p class="row packbar"><button type="button">all packs</button></p><div></div>`;
    const back = () => { list(); body.closest(".win").focus(); };
    body.querySelector("button").onclick = back;
    stopGame = bugillion(body.lastElementChild, { id: p.id, name: p.name, back });
  }
  list();
  const unsub = onUnlocked(() => { if (!stopGame || !body.querySelector(".gbody")) list(); });
  return () => { off = true; stopGame?.(); unsub(); };
}

// ---------- the unlock window: buy, restore on another device, and the code shown once after a purchase ----------
function unlock(body, session) {
  body.innerHTML = `<div class="pad"><h3>UNLOCK EVERYTHING \u00b7 $5</h3>
<p>one time. Unlimited, the archive, every past core dump, and every pack as it lands. no ads, ever.</p>
<div class="buy"></div><div class="paid" role="status" hidden></div>
<h3>have a code?</h3>
<form class="uf"><label class="sr" for="rcode">restore code</label><input id="rcode" type="text" maxlength="24" placeholder="restore or gift code" autocomplete="off" autocapitalize="characters" spellcheck="false"><button type="submit">restore</button></form>
<p class="note" role="status" id="rmsg"></p><div class="giftline"></div></div>`;
  const q = (s) => body.querySelector(s);
  config().then((c) => { const g = giftLine(c); if (g) q(".giftline").append(g); });
  const buy = q(".buy");
  let off = false;

  // Whether this device is unlocked; with ?unlocked=<session> the Worker also returns the restore code. The webhook can lag the redirect, so ask a few times.
  async function status(tries) {
    try {
      const r = await get(`/api/unlock?device=${device}` + (session ? "&session=" + encodeURIComponent(session) : ""));
      const u = r.ok ? await r.json() : {};
      if (u.unlocked && (u.code || !session)) return u;
      if (tries > 1 && !off) { await new Promise((ok) => setTimeout(ok, 1500)); return off ? {} : status(tries - 1); }
      return u;
    } catch { return {}; }
  }
  async function showBuy(announce) {
    const paid = q(".paid");
    if (session) {
      paid.hidden = false;
      paid.replaceChildren(el("p", "", "confirming your payment..."));
      buy.replaceChildren();
    }
    const [c, u] = await Promise.all([config(), status(session ? 8 : 1)]);
    if (off) return;
    buy.replaceChildren();
    if (session) {
      paid.replaceChildren(u.code ? el("p", "", "thank you. you are unlocked.") : el("p", "", u.unlocked ? "you are unlocked." : "waiting for the payment to arrive. this can take a minute."));
      if (u.code) {
        save("zd:code", u.code); // kept on this device so a reload does not lose it
        save("zd:session", ""); // the session id has done its job
        const k = el("p", "rcode", u.code);
        paid.append(el("p", "", "your restore code. write this down:"), k, el("p", "note", "it unlocks up to 5 devices. there is no email recovery."));
      }
    }
    if (u.unlocked) {
      buy.append(el("p", "stats", "unlocked on this device."));
      const kept = load("zd:code");
      if (kept && !u.code) buy.append(el("p", "", "your restore code:"), el("p", "rcode", kept));
      if (announce) document.dispatchEvent(new Event("zd:unlocked")); // locked windows reload
      return;
    }
    // Paid but the webhook has not landed (or the session is still pending): no second buy button, only a re-check.
    if (session) {
      const b = el("button", "", "check again");
      b.type = "button";
      b.onclick = () => showBuy(true);
      return buy.append(b);
    }
    if (c.paywall === false) buy.append(el("p", "note", "Everything is open right now. No unlock needed."));
    const b = el("button", "big", "opening soon");
    b.type = "button";
    b.disabled = true;
    if (typeof c.payUnlock === "string" && c.payUnlock.startsWith("https://")) {
      b.disabled = false;
      b.textContent = "UNLOCK \u00b7 $5";
      // Same tab: Stripe sends the buyer back to /?unlocked=<session>. The device id rides along as client_reference_id (letters, digits, - and _ only).
      b.onclick = () => (ev("buy"), location.assign(`${c.payUnlock}${c.payUnlock.includes("?") ? "&" : "?"}client_reference_id=${encodeURIComponent(device)}`));
    }
    buy.append(b);
  }
  q("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = q("#rcode").value.trim();
    if (!code) return;
    const msg = q("#rmsg");
    try {
      const r = await postJSON("/api/restore", { code });
      msg.textContent = r.ok ? "restored. this device is unlocked." : r.status === 404 ? "no unlock found for that code." : "that did not work. try again.";
      if (r.ok) showBuy(true);
    } catch { msg.textContent = "network error. try again."; }
  });
  showBuy(!!session);
  return () => { off = true; };
}

// ---------- refs.exe: search ref-radar. Names and blurbs are player-visible text, so they go through textContent. ----------
function refs(body) {
  const pad = el("div", "pad rfind");
  const form = el("form", "uf");
  form.setAttribute("role", "search");
  const input = el("input");
  input.type = "search";
  input.maxLength = 80;
  input.placeholder = "find a tool: wireshark, fuzzing, password cracking ...";
  input.setAttribute("aria-label", "find a tool");
  input.enterKeyHint = "search";
  input.spellcheck = false;
  input.autocapitalize = "off";
  input.autocomplete = "off";
  const go = el("button", "", "search");
  go.type = "submit";
  form.append(input, go);
  const status = el("p", "note");
  status.setAttribute("role", "status");
  const list = el("ul", "alist");
  const foot = el("p", "note");
  foot.append("powered by ref-radar · ", ext("ref.lookit.space", "https://ref.lookit.space"));
  pad.append(form, status, list, foot);
  body.append(pad);

  let seq = 0;
  async function search(raw) {
    const text = String(raw ?? "").trim();
    const n = ++seq;
    list.replaceChildren();
    if (!text) { status.textContent = "type a tool name to search."; return; }
    if (text.length > 80) { status.textContent = "keep it to 80 characters."; return; }
    status.textContent = "searching...";
    try {
      const r = await get("/api/refs?q=" + encodeURIComponent(text));
      const data = await r.json().catch(() => null);
      if (n !== seq) return;
      if (!r.ok || !data || data.down || !Array.isArray(data.hits)) { status.textContent = "ref-radar is offline. try again."; return; }
      for (const h of data.hits) {
        if (!h || typeof h.name !== "string" || typeof h.url !== "string" || !/^https:\/\/\S+$/.test(h.url)) continue;
        const li = el("li");
        li.append(ext(h.name, h.url));
        if (typeof h.why === "string" && h.why) li.append(el("p", "ab", h.why));
        list.append(li);
      }
      status.textContent = list.childElementCount ? "" : "nothing matched.";
    } catch {
      if (n !== seq) return;
      status.textContent = "ref-radar is offline. try again.";
    }
  }
  form.addEventListener("submit", (e) => { e.preventDefault(); search(input.value); });
  // A game can open this window already searching: it fires zd:refs with the answer's name.
  const onLook = (e) => { input.value = String(e.detail ?? "").slice(0, 80); search(input.value); };
  const win = body.closest(".win");
  win?.addEventListener("zd:refs", onLook);
  status.textContent = "type a tool name to search.";
  input.focus();
  return () => { seq++; win?.removeEventListener("zd:refs", onLook); };
}

// ---------- help.txt: FAQ, privacy, contact ----------
function help(body) {
  body.innerHTML = `<div class="pad">
<h3 id="faq">my answer didn't count</h3>
<p>Only answers on the day's list score. Typos and other names for the same thing are fine. Think one is missing? At the end of your run, "submit as 0-day" sends it in; if it is added, it is credited to your handle. Scores already given do not change.</p>
<h3>new day</h3>
<p>New prompts at 00:00 UTC. Same seven for everyone.</p>
<h3>install and remind</h3>
<p>Add this page to your home screen to run it like an app. For a daily nudge, add the calendar event: <span class="remind"></span></p>
<h3>file a prompt</h3>
<p>Got a prompt idea? Open bugreport.exe and file it.</p>
<h3>streak</h3>
<p>Play every UTC day to keep it. Miss one and it resets. It lives in this browser, so clearing site data or switching devices starts it over.</p>
<h3>LAN party</h3>
<p>Free for everyone. Open lan.exe and host a room: you get a 4-letter code to project. Players open zero.lookit.space on their phones, enter the code and a nickname (or use the link zero.lookit.space/#join=CODE). Everyone plays the same seven prompts from a finished day with a shared 25 second clock, and the room sees every answer after each prompt. Up to 60 players. Rooms close 2 hours after the last move.</p>
<p>Panic mode (the host picks it in the lobby): one player at a time holds the token. A listed answer nobody has used this round scores and passes it to the next player; a deep one (ring -2 or lower) buys 3 more seconds. A hidden watchdog fires after 10 to 30 seconds, and whoever holds the token gets a kernel panic. Most points wins; fewer panics breaks a tie.</p>
<h3>unlock</h3>
<p>$5 once. Save the restore code: it unlocks up to 5 devices, and there is no email recovery.</p><div class="giftline"></div>
<h3 id="board">board</h3>
<p>board.exe ranks today's Bugillion four ways: today, this week, streak and all time. It is opt-in: you pick a handle (and, if you like, one link to github, linkedin, x, gitlab and a few similar sites). Your profile belongs to this browser, so another device or cleared site data is a new profile. Board scores count the three "you could have said" answers of every prompt as 0, for everyone; your own result keeps its real score. A run needs the human check to enter the board. "leave the board" deletes your profile and all its rows.</p>
<h3 id="privacy">privacy</h3>
<p>No account. The board shows only players who join, with the handle and link they choose, and their board scores. A random id in this browser keeps your answers on our server. Answers that are not on the list, and anything you submit (with the handle you type), are kept so the lists can grow. Searches in ref-radar go through our server to ref.lookit.space. Stripe handles payment. Cloudflare Web Analytics counts page visits. We count players per country and how many devices press share or unlock, never who.</p>
<h3 id="contact">contact</h3><p class="mail"></p></div>`;
  body.querySelector(".remind").append(remindButton());
  config().then((c) => {
    const g = giftLine(c);
    if (g) body.querySelector(".giftline").append(g);
    const m = body.querySelector(".mail");
    if (!c.contact) { body.querySelector("#contact").remove(); return m.remove(); }
    const a = el("a", "", c.contact);
    a.href = "mailto:" + c.contact;
    m.append(a);
  });
}

// ---------- gift.txt: /?gift=cs_... after a gift purchase shows the code to pass on ----------
function gift(body, session) {
  body.innerHTML = `<div class="pad"><p class="gmsg" role="status">confirming your payment...</p><p class="rcode" hidden></p><p class="grow" hidden></p></div>`;
  const msg = body.querySelector(".gmsg"), code = body.querySelector(".rcode"), row = body.querySelector(".grow");
  let off = false;
  (async () => {
    // The webhook can lag the redirect: ask a few times, like the unlock window.
    for (let i = 0; i < 8 && !off && session; i++) {
      try {
        const r = await get("/api/gift?session=" + encodeURIComponent(session));
        const u = r.ok ? await r.json() : {};
        if (u.code) {
          msg.textContent = "send it to a friend: zero.lookit.space -> unlock -> have a code?";
          code.textContent = u.code; code.hidden = false;
          const b = el("button", "", "copy");
          b.type = "button";
          b.onclick = async () => { try { await navigator.clipboard.writeText(u.code); b.textContent = "copied"; } catch { b.textContent = "select the code to copy"; } };
          row.append(b); row.hidden = false;
          save("zd:gift", ""); // shown: the session id has done its job
          return;
        }
      } catch {}
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    if (!off) msg.textContent = session ? "waiting for the payment to arrive. reopen this page in a minute." : "no gift here. the code shows once, right after you pay.";
  })();
  return () => { off = true; };
}

// ---------- projects folder: about.txt, hire.exe, gear.txt ----------
const projects = (body) => {
  body.innerHTML = `<div class="pad"><p>projects</p></div>`;
  const list = el("p", "row");
  for (const id of ["about", "hire", "gear"]) {
    const a = APPS.find((x) => x.id === id);
    if (a.hidden?.()) continue;
    const b = el("button", "link", a.file ?? a.name);
    b.type = "button";
    b.onclick = () => openWin(id);
    list.append(b);
  }
  body.firstChild.append(list);
};

function about(body) {
  body.innerHTML = `<div class="pad"><p>Zero Daily is made by Jack Schliewe, an AI developer and security engineer in Baton Rouge (LSU computer science, cyber concentration).</p>
<p>Part of Schliewe Systems (schliewesystems.com): websites, hosting and small-business security.</p>
<p>Also by me: ref-radar (ref.lookit.space), a search index of reference code for coding agents.</p><div class="more"></div></div>`;
  const links = [["schliewesystems.com", "https://schliewesystems.com"], ["ref.lookit.space", "https://ref.lookit.space"]];
  const p = el("p", "row");
  for (const [t, h] of links) p.append(ext(t, h), " ");
  const more = body.querySelector(".more");
  more.append(p);
  config().then((c) => {
    if (typeof c.payTip === "string" && c.payTip.startsWith("https://")) more.append(el("p", "").appendChild(ext("tip jar", c.payTip)).parentNode);
    if (c.contact) { const m = el("p", ""); m.append(ext(c.contact, "mailto:" + c.contact)); more.append(m); }
  });
}

function hire(body) {
  body.innerHTML = `<div class="pad"><p>need a hand with security or a website?</p><p>free 15-min call with the maker of Zero Daily</p></div>`;
  const b = el("button", "", "book a call");
  b.type = "button";
  b.onclick = () => window.open(HIRE_URL, "_blank", "noopener");
  body.firstChild.append(b);
}

function gear(body) {
  const v = gearView();
  body.innerHTML = `<div class="pad"></div>`;
  if (!v) return body.firstChild.append(el("p", "", "nothing here yet."));
  body.firstChild.append(el("p", "note", v.disclosure));
  for (const g of v.items) {
    const p = el("p", "");
    p.append(ext(g.label, g.url, g.rel), ` \u00b7 ${g.why}`);
    body.firstChild.append(p);
  }
}

function howto(body) {
  body.innerHTML = `<div class="pad"><pre class="share"></pre></div>`;
  body.querySelector("pre").textContent = [
    "BUGILLION, one in a bugillion",
    "",
    "Seven prompts a day, 25 seconds each, the same for everyone.",
    "Type an answer. The rarer it is among today's players, the deeper the ring:",
    "  user 10, root 25, ring 0 40, ring -1 60, ring -2 85, ring -3 100 points",
    "Ring -3 is the 0day: an answer almost nobody found. 700 is a perfect run.",
    "Typos are forgiven. Nothing is shown until you answer.",
    `Honeypot (${HONEY_MARK}): it looks rare, but everyone thinks of it. 5 points.`,
    "Not on the list? permission denied: try again while the clock runs.",
    "At the end you see where you stand and every answer with its ring.",
    "Copy the result to share it. It has your score and ring bars, no answers.",
    "",
    "Unlimited, the archive and past days are behind the one-time unlock.",
  ].join("\n");
}

// zero.lookit.space/#join=ABCD opens lan.exe with the code filled in; lan.js takes it once.
let joinCode = null;
const takeJoin = () => { const c = joinCode; joinCode = null; return c; };
function route() {
  const m = /^#join=([A-Za-z]{4})$/.exec(location.hash);
  if (m) joinCode = m[1].toUpperCase();
  openWin(m ? "lan" : APPS.some((a) => a.id === location.hash.slice(1)) ? location.hash.slice(1) : "bugillion");
}

const APPS = [
  { id: "bugillion", name: "Bugillion", file: "bugillion.exe", art: "bug", build: bugillion },
  { id: "lan", name: "LAN party", file: "lan.exe", art: "lan", build: (body) => lanApp(body, { el, load, save, device, takeJoin }) },
  { id: "sudoku", name: "sudo ku", file: "sudoku.exe", art: "sudoku", build: (body) => sudokuApp(body, { el, load, save }) },
  { id: "exploitle", name: "Exploitle", file: "exploitle.exe", art: "target", build: (body) => exploitleApp(body, { el, load, save, device, lockCard, onUnlocked, post: postJSON }) },
  { id: "sus", name: "sus", file: "sus.exe", art: "sus", build: (body) => susApp(body, { el, load, save, device }) },
  { id: "howto", name: "how-to-play.txt", art: "txt", build: howto },
  { id: "refs", name: "ref-radar", file: "refs.exe", art: "radar", build: refs },
  { id: "unlimited", name: "Unlimited", file: "unlimited.exe", art: "inf", build: unlimited },
  { id: "board", name: "board.exe", file: "board.exe", art: "board", build: (body) => boardApp(body, { el, device, open: openWin }) },
  { id: "yesterday", name: "yesterday.log", art: "log", build: yesterday },
  { id: "archive", name: "Archive", art: "folder", build: archive },
  { id: "packs", name: "Packs", art: "pack", build: packs },
  { id: "unlock", name: "Unlock", file: "unlock.exe", art: "lock", build: (body) => unlock(body, pendingSession) },
  { id: "bugreport", name: "bugreport.exe", file: "file a prompt", art: "report", build: (body) => bugreportApp(body, { el, load, save, post: postJSON }) },
  { id: "help", name: "help.txt", art: "txt", build: help },
  { id: "projects", name: "projects", art: "folder", build: projects },
  // sub: no desktop icon, opened from the projects folder (or, for gift.txt, by the Stripe redirect).
  { id: "about", name: "about.txt", art: "txt", build: about, sub: true },
  { id: "hire", name: "hire.exe", art: "txt", build: hire, sub: true, hidden: () => !HIRE_URL },
  { id: "gear", name: "gear.txt", art: "txt", build: gear, sub: true, hidden: () => !gearView() },
  { id: "gift", name: "gift.txt", art: "txt", build: (body) => gift(body, pendingGift), sub: true },
];
const DESK = APPS.filter((a) => !a.sub);

// Desktop icons can be dragged anywhere (not on phones, which keep the grid). Positions stay in this browser.
function freeIcons() {
  if (matchMedia("(max-width: 700px), (max-height: 500px)").matches) return;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("zd:icons")) || {}; } catch {}
  const box = document.getElementById("icons");
  const icons = [...box.children];
  const grid = icons.map((b) => [b.offsetLeft, b.offsetTop]); // where the grid put them, read before any icon moves
  box.classList.add("free");
  const put = (b, x, y) => {
    b.style.left = Math.max(0, Math.min(x, box.clientWidth - b.offsetWidth)) + "px";
    b.style.top = Math.max(0, Math.min(y, box.clientHeight - b.offsetHeight)) + "px";
  };
  icons.forEach((b, i) => {
    const id = DESK[i].id;
    put(b, ...(saved[id] ?? grid[i]));
    let sx = 0, sy = 0, ox = 0, oy = 0, moved = false;
    b.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      sx = e.clientX; sy = e.clientY; ox = b.offsetLeft; oy = b.offsetTop; moved = false;
      b.setPointerCapture(e.pointerId);
    });
    b.addEventListener("pointermove", (e) => {
      if (!b.hasPointerCapture(e.pointerId)) return;
      if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return; // a click, not a drag
      moved = true;
      put(b, ox + e.clientX - sx, oy + e.clientY - sy);
    });
    b.addEventListener("pointerup", () => {
      if (!moved) return;
      saved[id] = [b.offsetLeft, b.offsetTop];
      try { localStorage.setItem("zd:icons", JSON.stringify(saved)); } catch {}
    });
    b.addEventListener("click", (e) => { if (moved) { e.stopImmediatePropagation(); moved = false; } }, true); // a drag does not open the app
  });
}

for (const a of DESK) {
  const b = el("button", "ico");
  b.dataset.app = a.id;
  b.type = "button";
  b.innerHTML = art(a.art, 40);
  b.append(el("span", "", a.name));
  b.onclick = () => openWin(a.id);
  document.getElementById("icons").append(b);
}
freeIcons();
mountWallpaper({ desk: document.querySelector(".desktop"), btn: document.getElementById("wp"), load, save, beep, bug: { rows: ART.bug, pal: PAL } });
document.getElementById("pbug").innerHTML = art("bug", 64);
// The taskbar block opens a small menu: sound, background, and show desktop (hides or shows every window: on a phone the way back to the desktop).
{
  const start = document.querySelector(".tbar .start"), menu = document.getElementById("smenu"), desk = document.getElementById("desk"), wins = document.getElementById("wins");
  const setMenu = (open) => { menu.hidden = !open; start.setAttribute("aria-expanded", String(open)); };
  start.onclick = () => setMenu(menu.hidden);
  desk.onclick = () => { wins.hidden = !wins.hidden; desk.textContent = wins.hidden ? "show windows" : "show desktop"; setMenu(false); };
  addEventListener("pointerdown", (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== start) setMenu(false); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { setMenu(false); start.focus(); } });
}

addEventListener("hashchange", () => (/^#join=/i.test(location.hash) ? route() : openWin(location.hash.slice(1))));
today().catch(() => setPlayers(0));
// Once a minute while the page is visible: a fresh blip. The next-run clock repaints each second (a textContent write).
setInterval(() => { if (!document.hidden) today(true).catch(() => {}); }, 60000);
setInterval(() => { if (!document.hidden) paintLive(); }, 1000);
bootScreen();

// Back from Stripe: /?unlocked=cs_...  opens the unlock window, which polls for the restore code. The session id leaves the address bar at once.
// The id is kept in localStorage until the restore code has been shown, so a reload before the webhook lands does not lose the purchase.
const SESSION_RE = /^cs_[A-Za-z0-9_]{8,200}$/;
let pendingSession = new URLSearchParams(location.search).get("unlocked");
if (pendingSession && SESSION_RE.test(pendingSession)) {
  save("zd:session", pendingSession);
  history.replaceState(null, "", location.pathname + "#unlock");
} else pendingSession = null;
if (!pendingSession) { const kept = load("zd:session"); if (kept && SESSION_RE.test(kept)) pendingSession = kept; }
// Back from the gift Payment Link: /?gift=cs_...  opens gift.txt. Same keep-until-shown rule as above (the session id waits in localStorage).
let pendingGift = new URLSearchParams(location.search).get("gift");
if (pendingGift && SESSION_RE.test(pendingGift)) {
  save("zd:gift", pendingGift);
  history.replaceState(null, "", location.pathname + "#gift");
} else { const kept = load("zd:gift"); pendingGift = kept && SESSION_RE.test(kept) ? kept : null; }
route();
