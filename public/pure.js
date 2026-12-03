// Pure helpers shared by the page (public/app.js) and the tests. Plain ES module, no DOM, no Worker APIs.

export const BARS = "▁▂▃▅▇█";

// ponytail: player counts and answer shares stay hidden until a day has CROWD players (owner, 2026-11-29: small numbers
// kill the hype). Rings and the histogram still work below it; only the raw numbers are held back.
export const CROWD = 100;
export const PROMPT_MS = 25000; // the clock for one prompt: the page shows it, the Worker enforces it (with SLACK_MS)
export const SLACK_MS = 5000; // what a slow network may add before the Worker calls an answer late
/** True when an answer made at `now` is too late: the prompt was never started, or its start is older than the clock plus the slack. */
export const isLate = (startedAt, now) => startedAt == null || now - startedAt > PROMPT_MS + SLACK_MS;
/** Milliseconds left on a prompt started at `startedAt`, never below 0. */
export const msLeft = (startedAt, now) => Math.max(0, PROMPT_MS - (now - startedAt));

// ---------- honeypot: an answer that looks rare but everyone who tries to be clever names it ----------
export const HONEY = "h"; // the bar value of a honeypot hit, next to the tiers 0-5 and null (a miss)
export const HONEY_POINTS = 5; // below the lowest ring, and no tier scores 5, so a locked 5 always means honeypot
export const HONEY_MARK = "¤";
export const HONEY_NOTE = "looked rare. everyone thinks of it.";
/** A locked result (or a server `mine`) as one bar value: null for a miss, HONEY, else its tier. */
export const barOf = (r) => (!r || r.miss ? null : r.honeypot ? HONEY : r.tier);
/** The depth-bar symbol for a bar value. */
export const barChar = (t) => (t == null ? "·" : t === HONEY ? HONEY_MARK : BARS[Math.max(0, Math.min(5, t))]);

// One ring per prompt: an empty circle for the most common answer, filling up to a bullseye for a 0day.
export const RING_MARKS = "\u25cb\u25d4\u25d1\u25d5\u25cf\u25c9";
/** The ring symbol for a bar value: a cross for a miss, the honeypot mark, else the circle for its tier. */
export const ringChar = (t) => (t == null ? "\u2715" : t === HONEY ? HONEY_MARK : RING_MARKS[Math.max(0, Math.min(5, t))]);

/** Five short lines: the run number, the score and band, 7 rings, 7 depth bars, the URL. No answers, no counts, no emoji. */
/** The run's exit code: the number of misses (0 = a clean run), shown like a shell's $?. */
export const exitCode = (tiers) => tiers.filter((t) => t == null).length;

export function shareText(number, tiers) {
  const total = tiers.reduce((sum, t) => sum + pointsFor(t), 0);
  return [`root@zd:~# ./bugillion ${number}`, `${total} \u00b7 ${bandFor(total).name} \u00b7 exit ${exitCode(tiers)}`, tiers.map(ringChar).join(""), tiers.map(barChar).join(""), cardUrl(number, tiers)].join("\n");
}

// A pack has more prompts than a daily run: its total is brought to the 7-prompt scale for bands, the curve and the memory map.
export const per7 = (total, size = 7) => Math.floor((total * 7) / size);

/** shareText for a pack run: the pack's name, no run number and no score card (the card is for 7 prompts). */
export function packShareText(name, tiers) {
  const total = tiers.reduce((sum, t) => sum + pointsFor(t), 0);
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return [`root@zd:~# ./bugillion --pack ${slug}`, `${total} \u00b7 ${bandFor(per7(total, tiers.length)).name} \u00b7 exit ${exitCode(tiers)}`, tiers.map(ringChar).join(""), tiers.map(barChar).join(""), "https://zero.lookit.space"].join("\n");
}

/** The share link: /s/<number>-<7 tiers, x = miss, h = honeypot> shows the score card in the preview; anything else gets the bare URL. */
export function cardUrl(number, tiers) {
  const id = `${number}-${tiers.map((t) => (t == null ? "x" : t)).join("")}`;
  return /^\d{1,5}-[0-5hx]{7}$/.test(id) ? `https://zero.lookit.space/s/${id}` : "https://zero.lookit.space";
}

/** The player's own best hit: {tier, prompt (1-based, the first one that reached it)} or null without a ring hit (misses and honeypots). */
export function deepestHit(tiers) {
  let best = null;
  tiers.forEach((t, i) => { if (Number.isInteger(t) && (!best || t > best.tier)) best = { tier: t, prompt: i + 1 }; });
  return best;
}

/** "2 runs to script kiddie": days left to the next streak rank, or "" at the top. */
export function nextRankText(streak) {
  const nx = STREAK_RANKS.find(([min]) => min > streak);
  return nx ? `${nx[0] - streak} ${nx[0] - streak === 1 ? "run" : "runs"} to ${nx[1]}` : "";
}

/** "05:12:09": the time left to the next UTC midnight. */
export function clockLeft(nowMs) {
  const s = Math.ceil(((Math.floor(nowMs / 864e5) + 1) * 864e5 - nowMs) / 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
}

/** "cron: next run in 05:12:09". */
export function nextDiveText(nowMs) {
  return `cron: next run in ${clockLeft(nowMs)}`;
}

/** Taskbar: "next run 05:12:09 · crypto · malware" (the teaser is the next run's categories); without a teaser just the clock. */
export function nextRunText(nowMs, teaser) {
  return `next run ${clockLeft(nowMs)}` + (teaser ? ` \u00b7 ${teaser}` : "");
}

// ---------- retry: answers that were not on the list ----------
export const REJECT_KEEP = 3;
/** The prompt's rejected attempts with `guess` added as the newest: no repeats (any case), the last REJECT_KEEP only. */
export function keepRejected(list, guess) {
  const g = guess.trim();
  const rest = (list ?? []).filter((x) => x.toLowerCase() !== g.toLowerCase());
  return g ? [...rest, g].slice(-REJECT_KEEP) : rest;
}

// ---------- 0-day credit: who sent in an answer that was missing from the list ----------
export const creditLine = (handle) => `0-day by ${handle}`;
export const promptByLine = (handle) => `prompt by ${handle}`;

// ---------- live blip: the latest deep hit, seen by everyone, with no counts ----------

export const BLIP_TIER = 3; // ring -1 or deeper
export const BLIP_SECS = 300;

/** Worker side: the last deep hit as `{ago, tier}` (whole seconds), or null when there is none. */
export function blipOf(at, tier, nowMs) {
  return at > 0 && tier >= BLIP_TIER ? { ago: Math.max(0, Math.floor((nowMs - at) / 1000)), tier } : null;
}

/** Page side: `last` came from /api/today fetched at `fetchedMs`; the taskbar line now, "today's run is live" once it is stale. */
export function liveText(last, fetchedMs, nowMs) {
  if (!last || last.ago + (nowMs - fetchedMs) / 1000 >= BLIP_SECS) return { text: "today's run is live", blink: false };
  return { text: `someone just hit ${RINGS[Math.max(0, Math.min(5, last.tier))]}`, blink: true };
}

// ---------- the free past day: one finished day per UTC day is open to every device ----------

/** The day everyone may play from the archive today: `finished` (any order) indexed by days-since-epoch mod count. Null when none. */
export function freeDay(finished, nowMs) {
  const days = [...finished].sort();
  return days.length ? days[Math.floor(nowMs / 864e5) % days.length] : null;
}

// ---------- scoring: shared by the Worker (src/logic.ts re-exports these) and the page ----------

export const RINGS = ["user", "root", "ring 0", "ring -1", "ring -2", "ring -3"];

/** Points per tier, indexed by tier 0-5. A prompt's points are locked at the tier /api/answer returned. */
export const POINTS = [10, 25, 40, 60, 85, 100];
export const MAX_SCORE = 700;

/** Points for a tier or HONEY. A miss, a skip or anything else is 0. */
export const pointsFor = (tier) => (tier === HONEY ? HONEY_POINTS : Number.isInteger(tier) && tier >= 0 && tier <= 5 ? POINTS[tier] : 0);

/** Privilege levels: the band for a day's total. */
export const BANDS = [
  { min: 0, name: "user", tag: "still in userland. the sun is out." },
  { min: 151, name: "root", tag: "you hold the keys. most players stop here." },
  { min: 251, name: "ring 0", tag: "kernel territory. every process answers to you." },
  { min: 351, name: "ring -1", tag: "below the OS. the hypervisor sees you." },
  { min: 450, name: "ring -2", tag: "firmware depths. the silicon talks back." },
  { min: 600, name: "ring -3", tag: "one in a bugillion." },
];
export function bandFor(total) {
  let b = BANDS[0];
  for (const x of BANDS) if (total >= x.min) b = x;
  return b;
}

/** "escalated 0x924 below userland": the total times ten, in hex. */
export const depthLine = (total) => (total > 0 ? `escalated 0x${(total * 10).toString(16).toUpperCase()} below userland` : "still in userland");

/** Streak ranks by consecutive days played: [min days, name]. */
export const STREAK_RANKS = [[0, "n00b"], [5, "script kiddie"], [14, "pentester"], [30, "red teamer"], [45, "APT"], [60, "nation-state"], [75, "fossil"], [100, "0day broker"], [150, "ring -3"]];
export function streakRank(days) {
  let r = STREAK_RANKS[0][1];
  for (const [min, name] of STREAK_RANKS) if (days >= min) r = name;
  return r;
}

/** Histogram bucket (0-70) for a total: tens of points, 700 shares the last bucket. */
export const bucketOf = (total) => Math.min(70, Math.floor(total / 10));

/** "Better than X% of finished players": whole percent of the done players in buckets below mine. 0 when nobody is done. */
export function percentile(hist, total, done) {
  if (!(done > 0)) return 0;
  let below = 0;
  for (let i = 0; i < bucketOf(total); i++) below += hist[i] ?? 0;
  return Math.floor((100 * below) / done);
}

/** The logbook from {day: total} and today's UTC day: streak (consecutive days ending today), games played, average, best, rank. */
export function bookStats(book, today) {
  const totals = Object.values(book);
  let streak = 0;
  for (let t = Date.parse(today); book[new Date(t).toISOString().slice(0, 10)] != null; t -= 864e5) streak++;
  const avg = totals.length ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length) : 0;
  return { streak, played: totals.length, avg, best: Math.max(0, ...totals), rank: streakRank(streak) };
}

// ---------- memory map: a run walks down a stylised address space, one point = one step ----------
export const WRAP_AT = 251; // the first point past the null page: the address underflows into kernel space
export const WRAP_TEXT = "integer underflow: 0x0 - 1 = 0xffffffffffffffff";
const ALL_ONES = 0xffffffffffffffffn;

/** The day's layout, top to bottom: {from (first point), name, hi, lo}. Base addresses slide with a seed from the Bugillion number
 *  (one per day, the same for everyone); the null page and the wrap target never move. */
export function memLayout(number) {
  let s = Math.imul(number ^ 0x5bd1e995, 0x9e3779b1) >>> 0 || 1;
  const rnd = (n) => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return BigInt(s % n); };
  const seg = (from, name, lo, size) => ({ from, name, lo, hi: lo + size });
  for (let i = 0; i < 4; i++) rnd(2); // neighbouring numbers start close together: mix them apart
  const stack = 0x7ffd00000000n + rnd(0xfff0) * 0x10000n;
  const libs = 0x7f0000000000n + rnd(0xf00) * 0x10000000n;
  const heap = 0x1000000n + rnd(0x1000) * 0x1000n;
  const text = 0x400000n + rnd(0x100) * 0x1000n;
  return [
    seg(0, "stack", stack, 0x21000n),
    seg(61, "shared libs", libs, 0x200000n),
    seg(111, "heap", heap, 0x21000n),
    seg(151, ".bss/.data", text + 0x200000n, 0x8000n),
    seg(201, ".text", text, 0x80000n),
    seg(241, "null page", 0n, 0xfffn),
    { from: WRAP_AT, name: "kernel", lo: 0xffffffff80000000n + rnd(0xff) * 0x200000n, hi: ALL_ONES },
    seg(351, "hypervisor/VMCS", 0x100000000n + rnd(0x40000) * 0x1000n, 0x1000n),
    seg(450, "SMRAM", 0x7a000000n + rnd(0x100) * 0x10000n, 0xffffn),
    seg(600, "ME firmware", 0x100000n + rnd(0x100) * 0x1000n, 0xfffffn),
  ];
}

/** Where `points` lands on day `number`: {address ("0x..."), segment, ring (the score band), index (segment, 0 = top)}.
 *  Addresses fall as points rise, inside each segment. */
export function memAt(points, number, layout = memLayout(number)) {
  const p = Math.max(0, Math.min(MAX_SCORE, Math.round(points)));
  let i = 0;
  while (i + 1 < layout.length && layout[i + 1].from <= p) i++;
  const g = layout[i], end = layout[i + 1] ? layout[i + 1].from - 1 : MAX_SCORE;
  const a = p === WRAP_AT ? ALL_ONES : (g.hi - ((g.hi - g.lo) * BigInt(p - g.from)) / BigInt(end - g.from)) & ~15n;
  return { address: "0x" + a.toString(16), segment: g.name, ring: bandFor(p).name, index: i };
}

/** The cursor's move for each bar value: [{from, to}] in points. `size`: how many prompts the whole run has. */
export function memStops(bars, size = 7) {
  let raw = 0, at = 0;
  return bars.map((t) => ({ from: at, to: (at = per7((raw += pointsFor(t)), size)) }));
}

export const wraps = (from, to) => from < WRAP_AT && to >= WRAP_AT;

/** What the map does for one locked result: {kind: "miss" | "honey" | "gem" | "deep" | "move", text (the event line, may be "")}. */
export function memEvent(t) {
  if (t == null) return { kind: "miss", text: "segfault (core dumped)" };
  if (t === HONEY) return { kind: "honey", text: "stack canary tripped" };
  if (t === 5) return { kind: "gem", text: "page fault... handled" };
  return { kind: t === 4 ? "deep" : "move", text: "" };
}

/** One locked result in the results log: `line` is shown, `more` is for screen readers only (the card already shows it).
 *  `moved` is what the memory map did, or "". */
export function logText(r, moved = "") {
  const line = r.miss ? (r.skip ? "skipped. nothing locked." : "time. nothing locked.") : `locked: ${r.name}, ${r.ringLabel}.`;
  return { line, more: [r.honeypot && HONEY_NOTE, !r.miss && r.blurb, moved].filter(Boolean).join(" ") };
}

/** `text` as hexdump rows of `width` bytes (UTF-8): {hex, ascii}. Anything unprintable shows as a dot in the ASCII column. */
export function hexRows(text, width = 8) {
  const bytes = new TextEncoder().encode(text), rows = [];
  for (let i = 0; i < bytes.length; i += width) {
    const b = Array.from(bytes.slice(i, i + width));
    rows.push({ hex: b.map((x) => x.toString(16).padStart(2, "0")).join(" "), ascii: b.map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : ".")).join("") });
  }
  return rows;
}

export const MARKS_MIN_DONE = 20; // finished players, the same floor as the histogram
/** Where today's finished players stopped: up to 3 histogram buckets holding 5% or more, as {points, pct}, top first.
 *  Nothing below CROWD players or MARKS_MIN_DONE finished. */
export function crowdMarks(hist, done, players) {
  if (!(players >= CROWD && done >= MARKS_MIN_DONE)) return [];
  return hist.map((n, b) => ({ points: b * 10, pct: Math.floor((100 * n) / done) }))
    .filter((m) => m.pct >= 5).sort((a, b) => b.pct - a.pct).slice(0, 3).sort((a, b) => a.points - b.points);
}

// ---------- sound: pitch climbs with the ring so a deep hit sounds deep-ish; chord = 0day ----------
export const blipHz = (step) => 220 * 2 ** (Math.max(1, Math.min(5, step)) / 6); // ring step 1..5 -> 247..392 Hz
export const CHORD_HZ = [330, 392, 494, 659];

// ---------- daily reminder: a calendar file, no push server ----------
// One repeating event at the next 00:00 UTC (when the new run goes up). `rand` is injected so the test is deterministic.
export function reminderIcs(nowMs, rand = Math.random().toString(36).slice(2, 10)) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
  const start = (Math.floor(nowMs / 86400000) + 1) * 86400000;
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zero Daily//reminder//EN", "BEGIN:VEVENT",
    `UID:${rand}@zero.lookit.space`, `DTSTAMP:${stamp(nowMs)}`, `DTSTART:${stamp(start)}`, "DURATION:PT10M",
    "RRULE:FREQ=DAILY", "SUMMARY:Bugillion: new run is up", "URL:https://zero.lookit.space",
    "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Bugillion: new run is up", "TRIGGER:PT0S", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR", "",
  ].join("\r\n");
}

// ---------- sus.exe ----------
// ponytail: the owner's booking link (Calendly, a free 15-minute call) for the security checkup; the line under the last card stays hidden while it is null.
export const HIRE_URL = "https://calendly.com/jack-schliewe/30min";
export const SUS_EPOCH = "2026-11-30"; // sus #1

/** sus.exe number of a UTC date "YYYY-MM-DD". */
export const susNumber = (day) => Math.round((Date.parse(day) - Date.parse(SUS_EPOCH)) / 864e5) + 1;

/** "sus.exe #1 · 7/8", a row of 8 blocks (▓ right, ░ wrong) and the URL. `right` is 8 booleans in card order. */
export function susShare(number, right) {
  return [`sus.exe #${number} · ${right.filter(Boolean).length}/${right.length}`, right.map((r) => (r ? "▓" : "░")).join(""), "https://zero.lookit.space"].join("\n");
}

// ---------- LAN party ----------
/** "1st", "2nd", "3rd", "4th", "11th", "22nd". */
export function ordinal(n) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** "LAN party · Bugillion #3 · 1st of 12"; panic mode names itself: "LAN party · panic · Bugillion #3 · 1st of 12". */
export const lanShare = (number, rank, total, mode) => `LAN party${mode === "panic" ? " · panic" : ""} · Bugillion #${number} · ${ordinal(rank)} of ${total}`;

// ---------- gear.txt ----------
// Recommended gear, EMPTY for now: {name, why, url, kind: "affiliate" | "plain"}. While it is empty the icon and the projects entry stay hidden.
export const GEAR = [];
export const GEAR_DISCLOSURE = "Some links here are affiliate links: I earn a commission if you buy through them, at no extra cost to you. As an Amazon Associate I earn from qualifying purchases.";

/** What gear.txt shows: null when there is no gear, else the disclosure (always first) and one row per item ("(affiliate)" marked, https links only). */
export function gearView(gear = GEAR) {
  const items = gear.filter((g) => g.url?.startsWith("https://")).map((g) => ({ ...g, label: g.kind === "affiliate" ? `${g.name} (affiliate)` : g.name, rel: g.kind === "affiliate" ? "sponsored noopener" : "noopener" }));
  return items.length ? { disclosure: GEAR_DISCLOSURE, items } : null;
}

// ---------- desktop wallpaper (drawn by public/wallpaper.js): grid walking, covering, preferences ----------
export const GRID = 32; // px, the CSS grid on .desktop
export const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // right, down, left, up
/** Grid crossings that fit a w x h desktop. Line n of the CSS grid is centred at gridPx(n). */
export const gridSize = (w, h) => ({ cols: Math.max(0, Math.floor((w - 31) / GRID) + 1), rows: Math.max(0, Math.floor((h - 31) / GRID) + 1) });
export const gridPx = (n) => 31.5 + n * GRID;
/** The pixel position of a walker {x, y (crossing), dir, t (0..1 of the way to the next)}. */
export const walkPos = (w) => [gridPx(w.x + DIRS[w.dir][0] * w.t), gridPx(w.y + DIRS[w.dir][1] * w.t)];

/** The direction to leave a crossing: ahead, or a turn with chance turnP (always at an edge). Reverses only in a dead end. */
export function turnDir({ x, y, dir }, cols, rows, rnd, turnP) {
  const open = (d) => { const nx = x + DIRS[d][0], ny = y + DIRS[d][1]; return nx >= 0 && ny >= 0 && nx < cols && ny < rows; };
  const turns = [(dir + 1) % 4, (dir + 3) % 4].filter(open);
  if (open(dir) && (!turns.length || rnd() >= turnP)) return dir;
  if (turns.length) return turns[Math.floor(rnd() * turns.length)];
  return (dir + 2) % 4;
}

/** Move a walker dist px along the grid lines, turning only at crossings. Returns a new walker. */
export function gridWalk(w, dist, cols, rows, rnd, turnP) {
  let { x, y, dir, t } = w;
  t += dist / GRID;
  while (t >= 1) {
    t -= 1; x += DIRS[dir][0]; y += DIRS[dir][1];
    dir = turnDir({ x, y, dir }, cols, rows, rnd, turnP);
  }
  return { ...w, x, y, dir, t };
}

/** True when one rect hides the whole w x h desktop (a maximised window, any window on a phone, the panic screen). */
export const covered = (rects, w, h, tol = 2) => rects.some((r) => r.left <= tol && r.top <= tol && r.right >= w - tol && r.bottom >= h - tol);
/** The wallpaper setting: the stored choice, else on unless the system asks for reduced motion. */
export const wallpaperOn = (stored, reduced) => (stored === "1" ? true : stored === "0" ? false : !reduced);
/** Opacity of a memory byte over its life: 0 up to peak and back to 0. */
export const fadeAlpha = (age, life, peak) => (age > 0 && age < life ? peak * Math.sin((Math.PI * age) / life) : 0);
/** Top edge of the rolling scanline band: it enters above the screen, leaves below it, then starts again. */
export const bandTop = (secs, h, band, period) => ((secs % period) / period) * (h + band) - band;

// Crawling bugs: {x, y, dir, t, pause (seconds), left (crossings before it heads off screen)}.
export const BUG_SPEED = 40; // px per second
/** A bug two crossings outside a random edge, heading in. */
export function spawnBug(cols, rows, rnd) {
  const dir = Math.floor(rnd() * 4), row = Math.floor(rnd() * rows), col = Math.floor(rnd() * cols);
  const [x, y] = [[-2, row], [col, -2], [cols + 1, row], [col, rows + 1]][dir];
  return { x, y, dir, t: 0, pause: 0, left: 8 + Math.floor(rnd() * 14) };
}
/** One frame of a bug: wait out a pause, else walk; at a crossing it may pause or turn. With no crossings left it walks straight out. */
export function bugStep(b, dt, cols, rows, rnd) {
  if (b.pause > 0) return { ...b, pause: Math.max(0, b.pause - dt) };
  const t = b.t + (dt * BUG_SPEED) / GRID;
  if (t < 1) return { ...b, t };
  const next = { ...b, x: b.x + DIRS[b.dir][0], y: b.y + DIRS[b.dir][1], t: 0, left: b.left - 1 };
  if (next.left <= 0) return next;
  const pause = rnd() < 0.12 ? 0.5 + rnd() * 1.5 : 0;
  return { ...next, pause, dir: turnDir(next, cols, rows, rnd, 0.25) };
}
export const bugGone = (b, cols, rows) => b.left <= 0 && (b.x < -1 || b.y < -1 || b.x > cols || b.y > rows);
/** Index of the bug under a click at (px, py), within r px; -1 for none. */
export const bugAt = (bugs, px, py, r = 22) => bugs.findIndex((b) => { const [x, y] = walkPos(b); return Math.hypot(x - px, y - py) <= r; });

/** A stored counter: a whole number, 0 for anything else. */
export const readCount = (s) => (/^\d{1,9}$/.test(s ?? "") ? Number(s) : 0);
/** The line near the corner mark; a counter at 0 is left out. */
export const scoreText = (bugs, corners) => [bugs && `bugs squashed: ${bugs}`, corners && `corners: ${corners}`].filter(Boolean).join(" \u00b7 ");

/**
 * One frame of the bouncing badge: {x, y, vx, vy} inside 0..maxX by 0..maxY. `hit`: it bounced. `corner`: it bounced
 * off one edge within tol px of the other; it then leaves the corner on both axes, so one visit counts once.
 */
export function bounceStep(m, dt, maxX, maxY, tol = 5) {
  const x = Math.max(0, Math.min(maxX, m.x + m.vx * dt)), y = Math.max(0, Math.min(maxY, m.y + m.vy * dt));
  const hitX = (x === 0 && m.vx < 0) || (x === maxX && m.vx > 0), hitY = (y === 0 && m.vy < 0) || (y === maxY && m.vy > 0);
  const corner = (hitX && Math.min(y, maxY - y) <= tol) || (hitY && Math.min(x, maxX - x) <= tol);
  const away = (pos, max) => (pos < max / 2 ? 1 : -1);
  const vx = corner ? Math.abs(m.vx) * away(x, maxX) : hitX ? -m.vx : m.vx;
  const vy = corner ? Math.abs(m.vy) * away(y, maxY) : hitY ? -m.vy : m.vy;
  return { x, y, vx, vy, hit: hitX || hitY, corner };
}
