// The living desktop background: one canvas behind the icons. Logic with rules lives in pure.js; this file draws.
import { CHORD_HZ, DIRS, GRID, bandTop, bounceStep, bugAt, bugGone, bugStep, covered, fadeAlpha, gridPx, gridSize, gridWalk, readCount, scoreText, spawnBug, turnDir, walkPos, wallpaperOn } from "./pure.js";

const TIERS = ["#aaaaaa", "#55ff55", "#55ffff", "#8c8cff", "#ff55ff", "#ffff55"]; // --t0..--t5
const pick = (n) => Math.floor(Math.random() * n);

// Packets: bright pixels on the grid lines with a short tail. Each enters at an edge and lives until its own walk takes it off the
// desktop (no timer); then a new one enters elsewhere.
function packets(view) {
  let list = [];
  const gone = (p) => p.x < -1 || p.y < -1 || p.x > view.cols || p.y > view.rows;
  // side 0..3: enters from the left, top, right or bottom edge, heading inward.
  const spawn = (inside) => {
    const dir = pick(4), across = dir % 2 === 0;
    const start = inside ? pick(across ? view.cols : view.rows) : dir < 2 ? -1 : across ? view.cols : view.rows;
    const p = across ? { x: start, y: pick(view.rows) } : { x: pick(view.cols), y: start };
    return { ...p, dir, t: 0, age: 0, speed: 50 + Math.random() * 60, color: TIERS[pick(TIERS.length)], tail: [] };
  };
  return {
    still: true,
    reset() { list = view.cols && view.rows ? Array.from({ length: view.small ? 2 : 5 }, () => ({ ...spawn(true), age: 1 })) : []; },
    step(dt) {
      list = list.map((p) => {
        if (gone(p)) return spawn(false);
        let { x, y, dir } = p, t = p.t + (p.speed * dt) / GRID;
        while (t >= 1) {
          t -= 1; x += DIRS[dir][0]; y += DIRS[dir][1];
          if (Math.random() < 0.3) dir = (dir + (Math.random() < 0.5 ? 1 : 3)) % 4; // left or right at a crossing, never back
        }
        return { ...p, x, y, dir, t, age: p.age + dt, tail: [walkPos(p), ...p.tail].slice(0, 10) };
      });
    },
    draw(g) {
      for (const p of list) {
        const fade = Math.min(1, p.age); // one second in
        g.fillStyle = p.color;
        [walkPos(p), ...p.tail].forEach(([x, y], i) => {
          g.globalAlpha = fade * (i ? 0.3 * (1 - i / 11) : 0.7);
          g.fillRect(x - 1.5, y - 1.5, 3, 3);
        });
      }
      g.globalAlpha = 1;
    },
  };
}

// Memory flicker: faint hex bytes fade in and out in the middle of random grid cells.
function memory(view) {
  let list = [];
  const spawn = () => ({ x: pick(view.cols), y: pick(view.rows), text: pick(256).toString(16).padStart(2, "0").toUpperCase(), age: 0, life: 3 + Math.random() * 5 });
  return {
    still: true,
    reset() { list = Array.from({ length: view.small ? 6 : 14 }, () => { const b = spawn(); return { ...b, age: Math.random() * b.life }; }); },
    step(dt) { list = list.map((b) => (b.age >= b.life ? spawn() : { ...b, age: b.age + dt })); },
    draw(g) {
      g.font = "11px ui-monospace, monospace";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillStyle = "#55ffff";
      for (const b of list) {
        g.globalAlpha = fadeAlpha(b.age, b.life, 0.16);
        g.fillText(b.text, gridPx(b.x) - GRID / 2, gridPx(b.y) - GRID / 2);
      }
      g.globalAlpha = 1;
    },
  };
}

// Crawling bugs: now and then one walks in along the grid. squash() turns the one under the pointer into a splat.
function crawlers(view, { rows, pal }) {
  const sprite = document.createElement("canvas");
  sprite.width = rows[0].length;
  sprite.height = rows.length;
  const s = sprite.getContext("2d");
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c !== ".") { s.fillStyle = pal[c]; s.fillRect(x, y, 1, 1); } }));
  let list = [], splats = [], wait = 4 + Math.random() * 4;
  return {
    still: false,
    reset() { list = []; splats = []; },
    step(dt) {
      wait -= dt;
      if (wait <= 0 && list.length < (view.small ? 1 : 2)) {
        list = [...list, spawnBug(view.cols, view.rows, Math.random)];
        wait = view.small ? 25 + Math.random() * 25 : 12 + Math.random() * 18;
      }
      list = list.map((b) => bugStep(b, dt, view.cols, view.rows, Math.random))
        .filter((b) => !bugGone(b, view.cols, view.rows) && b.x <= view.cols + 1 && b.y <= view.rows + 1); // the second test drops a bug stranded by a shrunk screen
      splats = splats.map((p) => ({ ...p, age: p.age + dt })).filter((p) => p.age < 1.5);
    },
    squash(px, py) {
      const i = bugAt(list, px, py);
      if (i < 0) return false;
      const [x, y] = walkPos(list[i]);
      list = list.filter((_, k) => k !== i);
      splats = [...splats, { x, y, age: 0, dots: Array.from({ length: 14 }, () => [pick(29) - 14, pick(29) - 14, 2 + pick(4)]) }];
      return true;
    },
    draw(g) {
      g.fillStyle = "#55ff55";
      for (const p of splats) {
        g.globalAlpha = 0.7 * (1 - p.age / 1.5);
        for (const [dx, dy, size] of p.dots) g.fillRect(p.x + dx, p.y + dy, size, size);
      }
      g.globalAlpha = 0.85;
      for (const b of list) {
        g.save();
        g.translate(...walkPos(b));
        g.rotate(((b.dir + 1) * Math.PI) / 2); // the mascot art faces up
        g.drawImage(sprite, -sprite.width, -sprite.height, sprite.width * 2, sprite.height * 2);
        g.restore();
      }
      g.globalAlpha = 1;
    },
  };
}

// The bouncing mark: a 0DAY pixel badge, screensaver style. A new colour on each bounce; a corner flashes the screen.
const GLYPHS = [["###", "#.#", "#.#", "#.#", "###"], ["##.", "#.#", "#.#", "#.#", "##."], [".#.", "#.#", "###", "#.#", "#.#"], ["#.#", "#.#", ".#.", ".#.", ".#."]]; // 0 D A Y
function badge(view, onCorner) {
  let m = null, maxX = 0, maxY = 0, color = 0, flash = 0;
  const unit = () => (view.small ? 2 : 3); // px per badge pixel
  const bounds = () => [Math.max(1, view.w - 19 * unit()), Math.max(1, view.h - 9 * unit())];
  return {
    still: true,
    reset() {
      [maxX, maxY] = bounds();
      // Unequal, random speeds: the path keeps drifting, so a corner is rare but reachable.
      const v = view.small ? 36 : 60, sign = () => (Math.random() < 0.5 ? -1 : 1);
      m = { x: Math.random() * maxX, y: Math.random() * maxY, vx: v * sign(), vy: v * (0.62 + Math.random() * 0.3) * sign() };
    },
    resize() { // keep the same relative spot: clamping to a smaller screen could drop it into a corner it never reached
      const [w, h] = bounds();
      m = { ...m, x: (m.x * w) / maxX, y: (m.y * h) / maxY };
      [maxX, maxY] = [w, h];
    },
    step(dt) {
      flash = Math.max(0, flash - dt);
      m = bounceStep(m, dt, maxX, maxY);
      if (m.hit) color = (color + 1) % TIERS.length;
      if (m.corner) { flash = 0.6; onCorner(); }
    },
    draw(g) {
      const u = unit(), x = Math.round(m.x), y = Math.round(m.y);
      g.fillStyle = TIERS[color];
      if (flash) { g.globalAlpha = 0.3 * flash; g.fillRect(0, 0, view.w, view.h); } // one soft pulse, 18% at most, fading out
      g.globalAlpha = 0.6;
      g.fillRect(x, y, 19 * u, 9 * u);
      g.globalAlpha = 1;
      g.fillStyle = "#00001a";
      GLYPHS.forEach((rows, i) => rows.forEach((row, ry) => [...row].forEach((c, rx) => {
        if (c === "#") g.fillRect(x + (2 + i * 4 + rx) * u, y + (2 + ry) * u, u, u);
      })));
    },
  };
}

// CRT life: one soft band rolls down, plus a very weak flicker. It is on the canvas, so it never dims or blurs any text.
function crt(view) {
  const BAND = 140, PERIOD = 11; // px, seconds
  let secs = 0, flicker = 0, fill = null;
  return {
    still: false,
    step(dt) { secs += dt; flicker = 0.004 + Math.random() * 0.006; }, // a 0.6% swing at most: no visible flashing
    draw(g) {
      if (!fill) {
        fill = g.createLinearGradient(0, 0, 0, BAND);
        [[0, 0], [0.5, 0.045], [1, 0]].forEach(([at, a]) => fill.addColorStop(at, `rgba(120,140,255,${a})`));
      }
      g.fillStyle = `rgba(120,140,255,${flicker})`;
      g.fillRect(0, 0, view.w, view.h);
      g.save();
      g.translate(0, bandTop(secs, view.h, BAND, PERIOD));
      g.fillStyle = fill;
      g.fillRect(0, 0, view.w, BAND);
      g.restore();
    },
  };
}

export function mountWallpaper({ desk, btn, load, save, beep, bug }) {
  const canvas = document.createElement("canvas");
  canvas.className = "wp";
  canvas.setAttribute("aria-hidden", "true");
  desk.prepend(canvas); // first child: the icons, the mark and the windows all paint above it
  const g = canvas.getContext("2d");
  if (!g) { btn.hidden = true; return; }

  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const phone = matchMedia("(max-width: 700px), (max-height: 500px)");
  const view = { w: 0, h: 0, cols: 0, rows: 0, small: false };
  const bugs = crawlers(view, bug);
  const mark = badge(view, () => {
    save("zd:corners", String(count("zd:corners") + 1));
    showScore();
    CHORD_HZ.forEach((hz) => beep(hz, 600));
  });
  const layers = [memory(view), packets(view), bugs, mark, crt(view)];
  let raf = 0, last = 0, stilled = false;
  const isOn = () => wallpaperOn(load("zd:wp"), motion.matches);

  function size() {
    const w = desk.clientWidth, h = desk.clientHeight, dpr = Math.min(2, devicePixelRatio || 1), small = phone.matches;
    const fresh = !view.w || small !== view.small;
    Object.assign(view, { w, h, small }, gridSize(w, h));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = false;
    layers.forEach((l) => (fresh ? l.reset?.() : l.resize?.()));
    stilled = false;
  }
  function draw(list = layers) {
    g.clearRect(0, 0, view.w, view.h);
    list.forEach((l) => l.draw(g));
  }
  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (last && t - last < 32) return; // about 30 fps
    const dt = last ? Math.min(0.1, (t - last) / 1000) : 1 / 30;
    last = t;
    layers.forEach((l) => l.step(dt));
    draw();
  }
  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  // The loop runs only when someone can see it, and never while a prompt clock is on screen.
  const wanted = () => !document.hidden
    && !covered([...document.querySelectorAll(".win, .panic, .boot")].map((e) => e.getBoundingClientRect()), view.w, view.h)
    && ![...document.querySelectorAll(".win .timer, .win .lantimer")].some((e) => e.getClientRects().length);
  function sync() {
    const on = isOn();
    btn.setAttribute("aria-pressed", String(on));
    canvas.hidden = !on;
    if (!on) return stop();
    if (motion.matches) { // reduced motion: one still frame, no loop
      stop();
      if (!stilled) { stilled = true; draw(layers.filter((l) => l.still)); }
      return;
    }
    if (!wanted()) return stop(); // the last frame stays up
    if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
  }

  // The counters sit by the corner mark as real text, so they stay readable.
  const score = document.createElement("p");
  score.className = "wpscore";
  desk.append(score);
  const count = (key) => readCount(load(key));
  // The counters show after a squash or a corner hit, then fade out about 3 s after the last one.
  let fadeT = 0;
  const showScore = () => {
    score.textContent = scoreText(count("zd:bugs"), count("zd:corners"));
    score.hidden = !score.textContent;
    score.classList.remove("gone");
    clearTimeout(fadeT);
    fadeT = setTimeout(() => score.classList.add("gone"), 3000);
  };
  score.textContent = scoreText(count("zd:bugs"), count("zd:corners"));
  score.hidden = true; // nothing shows at load: only right after an event
  // The canvas takes no pointer events: only a press on bare desktop can squash, so icons, windows and buttons work as before.
  desk.addEventListener("pointerdown", (e) => {
    if (e.button || canvas.hidden || motion.matches || e.target.closest(".ico, .win, button, a, input, select, textarea")) return;
    const r = canvas.getBoundingClientRect();
    if (!bugs.squash(e.clientX - r.left, e.clientY - r.top)) return;
    save("zd:bugs", String(count("zd:bugs") + 1));
    showScore();
    beep(160, 90);
    draw();
  });

  btn.addEventListener("click", () => { save("zd:wp", isOn() ? "0" : "1"); stilled = false; sync(); });
  addEventListener("resize", () => { size(); if (!motion.matches) draw(); sync(); });
  document.addEventListener("visibilitychange", sync);
  motion.addEventListener("change", () => { stilled = false; sync(); });
  // ponytail: a 2 Hz check instead of hooks in every window and game; it only reads rects.
  setInterval(sync, 500);
  size();
  draw(); // something to show even if the loop starts paused
  sync();
}
