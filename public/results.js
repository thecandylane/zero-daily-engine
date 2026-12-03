// The finished-dive screen and the catch lists. Plain ES module, imported by app.js.
// Server data comes from GET /api/catch; everything else (total, band, dive log, logbook, share text) is computed here from the player's own results.
import { getToken, verifyDevice } from "./turnstile.js";
import { memMap } from "./memmap.js";
import { exitCode, crowdMarks, memAt, memEvent, memStops, wraps, WRAP_TEXT, BANDS, bandFor, barOf, bookStats, bucketOf, creditLine, promptByLine, CROWD, HONEY, HONEY_MARK, HONEY_NOTE, deepestHit, depthLine, nextRankText, nextDiveText, pointsFor, reminderIcs, RINGS, shareText, packShareText, per7 } from "./pure.js";

export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const tcls = (t) => `c${t}`; // colour class for a tier: .c0 to .c5 in style.css
const rcls = (a) => (a.honeypot ? "honey" : tcls(a.tier)); // a honeypot has its own colour
const r1 = (n) => Math.round(n * 10) / 10;

// "remind me daily": downloads a repeating calendar event. Shared with help.txt.
export function remindButton() {
  const b = el("button", "link", "remind me daily");
  b.type = "button";
  b.onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([reminderIcs(Date.now())], { type: "text/calendar" }));
    a.download = "zero-daily.ics";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return b;
}

// ---------- the curve: everyone's totals, smoothed, with a YOU marker ----------
// ponytail: a 5-bucket moving average; swap for a real density estimate if the shape ever looks wrong.
// `bucket` is on the 7-prompt scale; `size` (the run's prompt count) only changes the axis labels.
function curve(hist, bucket, size) {
  const W = 320, H = 120, base = 100, n = hist.length;
  const sm = hist.map((_, i) => { let s = 0, k = 0; for (let j = i - 2; j <= i + 2; j++) if (j >= 0 && j < n) { s += hist[j]; k++; } return s / k; });
  const max = Math.max(1e-9, ...sm);
  const x = (i) => r1(((i + 0.5) / n) * W), y = (i) => r1(base - (sm[i] / max) * (base - 22));
  let d = `M${x(0)} ${y(0)}`;
  for (let i = 1; i < n; i++) d += ` Q${x(i - 1)} ${y(i - 1)} ${r1((x(i - 1) + x(i)) / 2)} ${r1((y(i - 1) + y(i)) / 2)}`;
  d += ` L${x(n - 1)} ${y(n - 1)}`;
  const mx = x(bucket);
  return `<svg class="curve" viewBox="0 0 ${W} ${H}" role="img" aria-label="Histogram of everyone's totals, with your place marked" focusable="false">
<path class="cfill" d="${d} L${x(n - 1)} ${base} L${x(0)} ${base} Z"/><path class="cline" d="${d}"/>
<line class="cax" x1="0" y1="${base}" x2="${W}" y2="${base}"/>
<line class="cyou" x1="${mx}" y1="14" x2="${mx}" y2="${base}"/><circle class="cdot" cx="${mx}" cy="${y(bucket)}" r="4"/>
<text class="clab you" x="${Math.min(Math.max(mx, 14), W - 14)}" y="10" text-anchor="middle">YOU</text>
<text class="clab" x="2" y="116">0</text><text class="clab" x="${W / 2}" y="116" text-anchor="middle">${size * 50}</text><text class="clab" x="${W - 2}" y="116" text-anchor="end">${size * 100}</text></svg>`;
}

// ---------- the dive log: prompts 1-7 across, depth down; each answer drops from the surface line ----------
function diveLog(tiers) {
  const L = 62, W = 360, H = 196, top = 18, step = 28, cw = (W - L - 8) / tiers.length;
  const ty = (t) => top + 14 + t * step;
  let s = `<svg class="dlog" viewBox="0 0 ${W} ${H}" role="img" aria-label="Stack trace: ${tiers.map((t, i) => `prompt ${i + 1} ${t == null ? "missed" : t === HONEY ? "honeypot" : RINGS[t]}`).join(", ")}" focusable="false">`;
  s += `<line class="surf" x1="${L - 6}" y1="${top}" x2="${W}" y2="${top}"/><text class="clab" x="2" y="${top + 4}">userland</text>`;
  RINGS.forEach((name, t) => { s += `<line class="grid" x1="${L}" y1="${ty(t)}" x2="${W}" y2="${ty(t)}"/><text class="clab ${tcls(t)}" x="2" y="${ty(t) + 4}">${name}</text>`; });
  tiers.forEach((t, i) => {
    const x = r1(L + (i + 0.5) * cw);
    s += `<text class="clab" x="${x}" y="${H - 4}" text-anchor="middle">${i + 1}</text>`;
    if (t == null) { s += `<circle class="miss" cx="${x}" cy="${top}" r="6"/>`; return; }
    if (t === HONEY) { s += `<text class="honeymk" x="${x}" y="${top + 6}" text-anchor="middle">${HONEY_MARK}</text>`; return; }
    const y = ty(t);
    s += `<line class="drop ${tcls(t)}" x1="${x}" y1="${top}" x2="${x}" y2="${y}"/>`;
    s += t === 5 ? `<path class="mk ${tcls(t)}" d="M${x} ${y - 9}L${x + 9} ${y}L${x} ${y + 9}L${x - 9} ${y}Z"/>` : `<circle class="mk ${tcls(t)}" cx="${x}" cy="${y}" r="${5 + t}"/>`;
  });
  return s + `</svg>`;
}

// ---------- the bearing: the band table, your band lit ----------
function bearing(total, size) {
  const mine = bandFor(per7(total, size)).name;
  const low = (b) => Math.ceil((b.min * size) / 7); // the band's first total in a run of `size` prompts
  const t = el("table", "bear");
  t.innerHTML = "<caption class=\"sr\">Privilege levels: score bands</caption>";
  BANDS.forEach((b, i) => {
    const hi = BANDS[i + 1] ? `${low(b)}-${low(BANDS[i + 1]) - 1}` : `${low(b)}+`;
    const tr = el("tr", b.name === mine ? "on" : "");
    if (b.name === mine) tr.setAttribute("aria-current", "true");
    const th = el("th", tcls(i), b.name);
    th.scope = "row";
    tr.append(th, el("td", "", hi), el("td", "", b.tag));
    t.append(tr);
  });
  return t;
}

// ---------- the catch: one row per prompt; a row opens every curated answer with its points and player count ----------
const BATCH = 40;
let uid = 0;
function lookRef(name, lookup) {
  if (typeof lookup !== "function" || typeof name !== "string" || !name) return null;
  const b = el("button", "link", "look it up on ref-radar");
  b.type = "button";
  b.onclick = () => lookup(name);
  return b;
}

function answerList(p, crowd, lookup) {
  const wrap = el("div", "cpanel-in");
  const count = (t) => p.answers.filter((a) => a.tier === t).length;
  let tier = -1, q = "", shown = 0;
  const chips = el("div", "chips");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "filter by ring");
  const chipBtns = [[-1, `All ${p.answers.length}`], ...[5, 4, 3, 2, 1, 0].map((t) => [t, `${RINGS[t]} ${count(t)}`])].map(([t, label]) => {
    const b = el("button", "chip " + (t >= 0 ? tcls(t) : "all"), label);
    b.type = "button";
    b.disabled = t >= 0 && count(t) === 0;
    b.onclick = () => { tier = t; paint(); };
    chips.append(b);
    return [t, b];
  });
  const search = el("input");
  search.type = "search";
  search.placeholder = "search answers";
  search.setAttribute("aria-label", "search answers");
  search.maxLength = 60;
  const ul = el("ul", "alist");
  const more = el("button", "", "show more");
  more.type = "button";
  const status = el("p", "note");
  status.setAttribute("role", "status");
  let list = [];

  function rows() {
    const end = Math.min(list.length, shown + BATCH);
    for (const a of list.slice(shown, end)) {
      const li = el("li", "ans" + (a.own ? " own" : ""));
      const head = el("div", "arow");
      head.append(el("span", "an", a.name + (a.own ? "  (you)" : "")), el("span", "ap " + rcls(a), `${a.honeypot ? HONEY_MARK + " " : ""}${a.ringLabel} · ${a.points}`), ...(crowd ? [el("span", "ac", plural(a.n, "player", "players"))] : []));
      li.append(head);
      if (a.credit) li.append(el("p", "credit", creditLine(a.credit)));
      if (a.honeypot) li.append(el("p", "hnote", HONEY_NOTE));
      if (a.blurb) li.append(el("p", "ab", a.blurb));
      const look = lookRef(a.name, lookup);
      if (look) li.append(look);
      ul.append(li);
    }
    shown = end;
    more.hidden = shown >= list.length;
    more.textContent = `show ${Math.min(BATCH, list.length - shown)} more`;
  }
  function paint() {
    chipBtns.forEach(([t, b]) => b.setAttribute("aria-pressed", String(t === tier)));
    const needle = q.trim().toLowerCase();
    list = p.answers.filter((a) => (tier < 0 || a.tier === tier) && (!needle || a.name.toLowerCase().includes(needle)));
    ul.replaceChildren();
    shown = 0;
    rows();
    status.textContent = plural(list.length, "answer", "answers");
  }
  search.oninput = () => { q = search.value; paint(); };
  more.onclick = rows;
  wrap.append(chips, search, status, ul, more);
  paint();
  return wrap;
}

/** The catch for one day's data from /api/catch: a section with one expandable row per prompt. */
export function catchSection(data, lookup) {
  const sec = el("div", "catch");
  const crowd = data.players >= CROWD; // below CROWD no per-answer counts (see CROWD in pure.js)
  data.prompts.forEach((p, i) => {
    const id = "cp" + ++uid;
    const row = el("div", "crow");
    const head = el("button", "chead");
    head.type = "button";
    head.setAttribute("aria-expanded", "false");
    head.setAttribute("aria-controls", id);
    const m = p.mine;
    head.append(el("span", "cq", `${i + 1}. ${p.text}`));
    if (p.credit) head.append(el("span", "pby", promptByLine(p.credit)));
    const ca = el("span", "ca " + (m ? rcls(m) : "none"), m ? m.name + " " : data.finished === false ? `${p.answers.length} curated answers` : "no answer locked ");
    if (m) ca.append(el("span", "nw", `· ${m.ringLabel} · +${m.points}`));
    else if (data.finished !== false) ca.append(el("span", "nw", "· +0"));
    head.append(ca);
    if (m?.credit) head.append(el("span", "credit", creditLine(m.credit)));
    if (m?.honeypot) head.append(el("span", "hnote", `${HONEY_MARK} ${HONEY_NOTE}`));
    if (m && crowd) head.append(el("span", "cn", m.others === 0 ? "nobody else chose this" : `${plural(m.others, "other player", "other players")} chose this`));
    const panel = el("div", "cpanel");
    panel.id = id;
    panel.hidden = true;
    head.onclick = () => {
      const open = panel.hidden;
      if (open && !panel.firstChild) panel.append(answerList(p, crowd, lookup)); // built on first open: a long list costs nothing until someone looks
      panel.hidden = !open;
      head.setAttribute("aria-expanded", String(open));
    };
    row.append(head, panel);
    // The player's own answer, outside the header button, so it can be looked up without opening the list.
    const mine = lookRef(m?.name, lookup);
    if (mine) row.append(mine);
    sec.append(row);
  });
  return sec;
}

// ---------- the memory map replay: the seven locked answers walk down the map again ----------
/** Builds the section into `box`; returns its stop function. */
function replay(box, ctx, data) {
  const bars = data.prompts.map((p) => barOf(p.mine)), stops = memStops(bars, bars.length);
  const map = memMap({ number: ctx.num, beep: ctx.beep });
  map.setMarks(crowdMarks(data.hist, data.done, data.players));
  const moves = data.prompts.map((p, i) => ({ ...stops[i], t: bars[i], blurb: p.answers.find((a) => a.own)?.blurb ?? "" }));
  const last = moves.at(-1);
  const rest = () => { map.play(last, false); say.textContent = ""; };
  // The same walk as text, for everyone.
  const list = el("ol", "mmlist");
  data.prompts.forEach((p, i) => {
    const m = memAt(stops[i].to, ctx.num), note = [memEvent(bars[i]).text, wraps(stops[i].from, stops[i].to) && WRAP_TEXT].filter(Boolean).join(" · ");
    list.append(el("li", "", `${p.mine?.name ?? "no answer"}: ${m.address} (${m.segment})${note ? " · " + note : ""}`));
  });
  const say = el("p", "note");
  say.setAttribute("aria-live", "polite");
  let off = false;
  box.append(map.root, say);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const go = el("button", "", "replay the run");
    go.type = "button";
    go.onclick = async () => {
      go.setAttribute("aria-disabled", "true"); // not `disabled`: focus stays on the button
      if (go.dataset.busy) return;
      go.dataset.busy = "1";
      for (let i = 0; i < moves.length && !off; i++) {
        say.textContent = `${i + 1}/${moves.length} ${[data.prompts[i].mine?.name ?? "no answer", moves[i].blurb, memEvent(bars[i]).text, wraps(moves[i].from, moves[i].to) ? WRAP_TEXT : ""].filter(Boolean).join(". ")}`;
        await map.play(moves[i], true);
        await new Promise((r) => setTimeout(r, 900)); // time to read
      }
      delete go.dataset.busy;
      go.removeAttribute("aria-disabled");
      if (!off) rest();
    };
    box.append(go);
  }
  box.append(list);
  rest();
  return () => { off = true; map.stop(); };
}

// ---------- the whole screen for a finished run: today's, or a pack's ----------
/** ctx: {pack ({id, name, back()}, only for a pack run: no logbook, countdown, claims or feedback), beep(hz, ms, vol), day, num, device, tiers (null = miss), missed (prompt ids), claims ([{id, text, attempts}]), load, save, post(path, body), open(appId, section), lookup(name), fix(mines), restart()}. Returns a stop function. */
export function renderResults(root, ctx) {
  const timers = [];
  let stopped = false, stopMap = null;
  const pack = ctx.pack, size = ctx.tiers.length;
  const sec = (cls, h) => { const s = el("section", "rsec " + (cls ?? "")); if (h) s.append(el("h3", "", h)); root.append(s); return s; };
  root.replaceChildren();

  const head = sec("rhead");
  head.tabIndex = -1; // app.js moves focus here when the dive ends, so a keyboard or screen-reader player lands on the score
  // One line under the score; ctx.num > 1 means a day came before today.
  if (!pack && ctx.num > 1) {
    const y = el("p", "note", "yesterday's 0day is out -> ");
    const yb = el("button", "link", "yesterday.log");
    yb.type = "button";
    yb.onclick = () => ctx.open("yesterday");
    y.append(yb);
    head.after(y);
  }

  // buttons
  const acts = sec("acts");
  const verb = navigator.share ? "SHARE RESULT" : "COPY RESULT"; // phones get the share sheet
  const copy = el("button", "big", verb);
  copy.type = "button";
  const pre = el("pre", "share");
  const say = el("p", "note");
  say.setAttribute("role", "status");
  let share = "", copyT = 0;
  copy.onclick = async () => {
    if (!pack) ctx.post("/api/ev", { kind: "share" }).catch(() => {});
    try {
      if (navigator.share) { await navigator.share({ text: share }).catch((e) => { if (e?.name !== "AbortError") throw e; }); return; }
      await navigator.clipboard.writeText(share);
      say.textContent = "copied. paste it anywhere.";
      copy.textContent = "COPIED";
      clearTimeout(copyT);
      copyT = setTimeout(() => { copy.textContent = verb; }, 2000);
    } catch { getSelection().selectAllChildren(pre); say.textContent = "could not copy. text selected: press Ctrl+C or Cmd+C."; }
  };
  acts.append(copy, pre, say);
  const row = el("p", "row");
  for (const [label, app] of [["KEEP HACKING ∞", "unlimited"], ["ARCHIVE", "archive"], ["PACKS", "packs"], ["UNLOCK $5", "unlock"]]) {
    const b = el("button", "", label);
    b.type = "button";
    b.onclick = () => (pack && app === "packs" ? pack.back() : ctx.open(app));
    row.append(b);
  }
  acts.append(row);
  if (!pack) boardLine(acts, ctx, () => stopped);

  if (ctx.claims.length) claimList(sec("claims", "not on the list?"), ctx);

  const cur = sec("", "histogram");
  const curBody = el("div", "", "loading the histogram...");
  cur.append(curBody);
  const log = sec("", "stack trace");
  const mm = sec("", "memory map");
  const mmBody = el("div");
  mm.hidden = true; // filled once the server's locked results (and their blurbs) are in
  mm.append(mmBody);
  const bear = sec("", "privilege levels");
  const cat = sec("", "core dump");
  const catBody = el("div", "", "loading the core dump...");
  cat.append(catBody);

  // The logbook, the next-run clock and the feedback form are about the daily: a pack run builds them off screen.
  const daily = (cls, h) => (pack ? el("section") : sec(cls, h));
  const lb = daily("", ".bash_history");
  const stats = el("p", "stats");
  const rank = el("p", "note");
  const next = el("p", "next");
  lb.append(stats, rank, next, remindButton());

  const fbSec = daily("", "tell us");
  feedback(fbSec, ctx);
  // Quiet tip jar next to feedback: the line is placed now (so it sits above the footer, once per render)
  // and filled when the config lands; hidden when PAY_TIP is unset or the results were stopped.
  const tip = el("p", "note", "enjoying it? ");
  tip.hidden = true;
  fbSec.append(tip);
  fetch("/api/config").then((r) => r.json()).then((c) => {
    if (stopped || typeof c.payTip !== "string" || !c.payTip.startsWith("https://")) return;
    const a = el("a", "", "tip jar");
    a.href = c.payTip; a.target = "_blank"; a.rel = "noopener";
    tip.append(a);
    tip.hidden = false;
  }).catch(() => {});

  const foot = el("p", "row foot");
  for (const [label, hash] of [["FAQ", "faq"], ["privacy", "privacy"]]) {
    const b = el("button", "link", label);
    b.type = "button";
    b.onclick = () => ctx.open("help", hash);
    foot.append(b);
  }
  root.append(foot);

  // Everything that comes from the tiers: first from the player's own results, again from the server's if the two differ.
  function paint(tiers) {
    const total = tiers.reduce((s, t) => s + pointsFor(t), 0);
    const band = bandFor(per7(total, size));
    head.replaceChildren(el("p", "rt", "BUGILLION"), el("p", "note", pack ? `pack ${pack.name}: exit ${exitCode(tiers)}` : `run #${ctx.num}: exit ${exitCode(tiers)}`), el("p", "rtotal " + tcls(Math.min(5, BANDS.indexOf(band))), String(total)), el("p", "rdepth", depthLine(total)), el("p", "rband", band.name));
    log.replaceChildren(el("h3", "", "stack trace"));
    log.insertAdjacentHTML("beforeend", diveLog(tiers));
    log.append(el("p", "note", "deeper = rarer, empty = miss" + (tiers.includes(HONEY) ? `, ${HONEY_MARK} = honeypot` : "")));
    bear.replaceChildren(el("h3", "", "privilege levels"), bearing(total, size));
    share = pack ? packShareText(pack.name, tiers) : shareText(ctx.num, tiers);
    pre.textContent = share;
    if (pack) return;
    // logbook: this browser only. Days finished before the logbook existed are read from their saved progress.
    const book = (() => { try { return JSON.parse(ctx.load("zd:book")) || {}; } catch { return {}; } })();
    try {
      for (const k of Object.keys(localStorage)) {
        if (!/^zd:\d{4}-\d\d-\d\d$/.test(k) || book[k.slice(3)] != null) continue;
        const r = JSON.parse(localStorage.getItem(k))?.res;
        if (Array.isArray(r) && r.length === 7) book[k.slice(3)] = r.reduce((s, x) => s + pointsFor(barOf(x)), 0);
      }
    } catch { /* storage blocked or a bad entry: the logbook starts from today */ }
    if (book[ctx.day] !== total) book[ctx.day] = total;
    ctx.save("zd:book", JSON.stringify(book));
    const st = bookStats(book, ctx.day);
    stats.replaceChildren();
    [`STREAK ${st.streak}`, `PLAYED ${st.played}`, `AVG ${st.avg}`, `BEST ${st.best}`].forEach((t) => stats.append(el("span", "nw", t)));
    rank.textContent = `streak rank: ${st.rank}` + (nextRankText(st.streak) ? ` · ${nextRankText(st.streak)}` : "");
    streak = st.streak;
  }
  let tiers = ctx.tiers, streak = 0;
  paint(tiers);

  const born = new Date().toISOString().slice(0, 10);
  const tick = () => {
    // Past UTC midnight the countdown is over: offer the new dive instead of a clock that wraps to 24:00:00.
    if (new Date().toISOString().slice(0, 10) !== born) {
      const b = el("button", "big", "NEW RUN IS UP · RUN IT");
      b.type = "button";
      b.onclick = ctx.restart;
      next.replaceChildren(b);
      timers.forEach(clearInterval);
      return;
    }
    next.textContent = nextDiveText(Date.now()).toUpperCase() + (streak >= 2 ? " · PLAY IT TO KEEP YOUR STREAK" : "");
  };
  if (!pack) {
    tick();
    timers.push(setInterval(tick, 1000));
  }

  // server part
  async function loadServer() {
    const data = await getCatch(ctx);
    if (stopped) return;
    if (!data) {
      curBody.textContent = "";
      catBody.replaceChildren(el("p", "note", "could not load the core dump."));
      const b = el("button", "", "retry");
      b.type = "button";
      b.onclick = () => { catBody.textContent = "loading the core dump..."; loadServer(); };
      catBody.append(b);
      return;
    }
    // The server's tiers are the locked ones. If this browser's copy differs (a day played before this release, or an answer whose
    // reply was lost), repaint from the server and write the corrected results back.
    const server = data.prompts.map((p) => barOf(p.mine));
    if (data.finished && server.join() !== tiers.join()) {
      tiers = server;
      ctx.fix(data.prompts.map((p) => p.mine));
      paint(tiers);
    }
    curBody.replaceChildren();
    if (data.players < CROWD) {
      // Few players: no histogram or percentile (they would expose small counts); show the player's own best instead.
      const d = deepestHit(tiers);
      cur.firstChild.textContent = "deepest hit";
      curBody.append(el("p", "pct", d ? `${RINGS[d.tier]} on prompt ${d.prompt}` : tiers.includes(HONEY) ? (pack ? "only honeypots in this pack." : "only honeypots today. tomorrow.") : pack ? "no hits in this pack." : "no hits today. tomorrow."));
    } else if (data.done >= 20) {
      curBody.insertAdjacentHTML("beforeend", curve(data.hist, bucketOf(per7(data.total, size)), size));
      curBody.append(el("p", "pct", `you outran ${data.percentile}% of ${pack ? "this pack's" : "today's"} players`));
    } else curBody.append(el("p", "note", `the histogram fills in as more players finish. check back later${pack ? "" : " today"}.`));
    if (data.finished) {
      mm.hidden = false;
      stopMap = replay(mmBody, ctx, data);
    }
    catBody.replaceChildren(catchSection(data, ctx.lookup));
  }
  loadServer();

  return () => { stopped = true; stopMap?.(); timers.forEach(clearInterval); clearTimeout(copyT); };
}

/** Today's catch. Misses are told to the server first (a timeout or skip is only local until then). Falls back to the copy cached for the day. */
async function getCatch(ctx) {
  // A pack's copy has its own prefix, so the one-day prune below never drops it.
  const key = (ctx.pack ? "zd:packcatch:" : "zd:catch:") + ctx.day;
  const where = ctx.pack ? { pack: ctx.pack.id } : { day: ctx.day };
  // Idempotent: a miss already on the server comes back as is.
  await Promise.all(ctx.missed.map((promptId) => ctx.post("/api/answer", { ...where, promptId, miss: true }).catch(() => null)));
  let r = null;
  const ask = () => fetch(`/api/catch?${new URLSearchParams({ ...where, device: ctx.device })}`, { signal: AbortSignal.timeout(8000) });
  try {
    r = await ask();
    // Gate on: pass Turnstile once (invisible unless Cloudflare wants a click), then ask again.
    if (r.status === 403 && (await r.clone().json().catch(() => ({}))).error === "verify" && (await verifyDevice(ctx.device))) r = await ask();
  } catch { /* offline: use the cached copy */ }
  if (r?.ok) {
    const d = await r.json();
    try {
      if (!ctx.pack) for (const k of Object.keys(localStorage)) if (k.startsWith("zd:catch:") && k !== key) localStorage.removeItem(k); // one day's copy at a time
    } catch { /* storage blocked: nothing to prune */ }
    ctx.save(key, JSON.stringify(d));
    return d;
  }
  try { return JSON.parse(ctx.load(key)); } catch { return null; }
}

// ---------- 0-day claims: send in a rejected answer, to be added to the list under your handle ----------
function claimList(box, ctx) {
  const key = "zd:claimed:" + ctx.day;
  const sent = () => { try { return JSON.parse(ctx.load(key)) || []; } catch { return []; } };
  box.append(el("p", "note", "think one of your rejected answers belongs there? if it is added, it is credited to you. today's score stays."));
  for (const c of ctx.claims) {
    const row = el("div", "claim");
    row.append(el("p", "cq", c.text), el("p", "note", `you tried: ${c.attempts.join(", ")}`));
    const status = el("p", "note");
    status.setAttribute("role", "status");
    if (sent().includes(c.id)) status.textContent = "submitted as 0-day.";
    else {
      const open = el("button", "", "submit as 0-day");
      open.type = "button";
      open.onclick = () => { const f = claimForm(c, ctx, status, () => ctx.save(key, JSON.stringify([...sent(), c.id]))); open.replaceWith(f); f.querySelector("select:not([hidden]), input").focus(); };
      row.append(open);
    }
    row.append(status);
    box.append(row);
  }
}

function claimForm(c, ctx, status, done) {
  const f = el("form", "uf");
  f.autocomplete = "off";
  const pick = el("select");
  pick.setAttribute("aria-label", "which answer");
  pick.append(...[...c.attempts].reverse().map((a) => new Option(a, a))); // the last try first
  pick.hidden = c.attempts.length < 2;
  const handle = el("input");
  handle.type = "text";
  handle.maxLength = 16;
  handle.placeholder = "handle (optional)";
  handle.setAttribute("aria-label", "your handle, optional");
  handle.value = ctx.load("zd:handle") ?? "";
  const go = el("button", "", "send");
  go.type = "submit";
  f.append(pick, handle, go);
  f.onsubmit = async (e) => {
    e.preventDefault();
    go.disabled = true;
    status.textContent = "sending...";
    try {
      const token = await getToken(); // null while the Turnstile gate is off
      const r = await ctx.post("/api/claim", { day: ctx.day, prompt: c.id, text: pick.value, handle: handle.value.trim(), token });
      const j = await r.json().catch(() => ({}));
      ctx.save("zd:handle", handle.value.trim());
      if (r.ok || j.error === "already submitted for this prompt") { done(); f.remove(); status.textContent = "submitted as 0-day."; return; }
      status.textContent = j.error ?? "that did not go through. try again.";
    } catch { status.textContent = "that did not go through. try again."; }
    go.disabled = false;
  };
  return f;
}

// ---------- feedback: a prompt idea (one a day) and a 1-5 rating ----------
function feedback(box, ctx) {
  const f = el("form", "uf");
  f.autocomplete = "off";
  const lab = el("label", "sr", "got an idea for a prompt?");
  const ta = el("input");
  ta.type = "text";
  ta.minLength = 3;
  ta.maxLength = 200;
  ta.placeholder = "got an idea for a prompt?";
  ta.id = "idea-" + ++uid;
  lab.htmlFor = ta.id;
  const go = el("button", "", "send");
  go.type = "submit";
  const m1 = el("p", "note");
  m1.setAttribute("role", "status");
  f.append(lab, ta, go);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (text.length < 3) return (m1.textContent = "a few more words, please.");
    try {
      const r = await ctx.post("/api/suggest", { text });
      if (r.status === 429) m1.textContent = "one idea a day. thanks, send more tomorrow.";
      else if (r.ok) { m1.textContent = "thanks. we read every one."; ta.value = ""; }
      else m1.textContent = "that did not go through. try again.";
    } catch { m1.textContent = "network error. try again."; }
  };

  const stars = el("div", "stars");
  stars.setAttribute("role", "group");
  stars.setAttribute("aria-label", "rate this run, 1 to 5");
  const m2 = el("p", "note");
  m2.setAttribute("role", "status");
  const rated = Number(ctx.load("zd:rate:" + ctx.day)) || 0;
  const btns = [1, 2, 3, 4, 5].map((n) => {
    const b = el("button", "", String(n));
    b.type = "button";
    b.setAttribute("aria-pressed", String(n === rated));
    b.onclick = async () => {
      try {
        const r = await ctx.post("/api/rate", { day: ctx.day, stars: n });
        if (!r.ok) throw new Error(r.status);
        ctx.save("zd:rate:" + ctx.day, String(n));
        btns.forEach((x, i) => x.setAttribute("aria-pressed", String(i + 1 === n)));
        m2.textContent = "thanks.";
      } catch { m2.textContent = "that did not go through. try again."; }
    };
    stars.append(b);
    return b;
  });
  box.append(f, m1, el("p", "", "rate this run: 1-5"), stars, m2);
}

/** One quiet line under the buttons: your place on today's board if you joined, else a link to join. Never blocks the screen.
 *  A joined device that finished without today's human check passes it here (invisible unless Cloudflare wants a click), so the run is filed. */
async function boardLine(into, ctx, gone) {
  const line = el("p", "note");
  into.append(line);
  const me = async () => { const r = await fetch(`/api/board/me?device=${encodeURIComponent(ctx.device)}`, { signal: AbortSignal.timeout(8000) }); return r.ok ? r.json() : null; };
  try {
    let j = await me();
    if (gone() || !j) return;
    if (j.joined && j.rank === undefined) {
      if (j.verify && (await verifyDevice(ctx.device))) await ctx.post("/api/board/sync", {});
      else await new Promise((ok) => setTimeout(ok, 1500)); // the run is being filed
      j = (await me()) ?? j;
      if (gone()) return;
    }
    if (j.joined) {
      const b = el("button", "link", j.rank !== undefined ? `#${j.rank} today on the board` : "board");
      b.type = "button";
      b.onclick = () => ctx.open("board");
      line.append(b);
    } else {
      const b = el("button", "link", "put your handle on the board");
      b.type = "button";
      b.onclick = () => ctx.open("board");
      line.append(b);
    }
  } catch { /* offline: no line */ }
}
