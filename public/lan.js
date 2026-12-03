// lan.exe: a live Bugillion room for a class, club or friends. The Room Durable Object (src/room.ts) is the only clock and the only
// place answers live; this page draws what the server sends. Every name and answer is set with textContent, never parsed as HTML.
import { creditLine, HONEY_MARK, HONEY_NOTE, lanShare, promptByLine } from "./pure.js";
import { getToken } from "./turnstile.js";

const KEY = "zd:lan"; // {code, role, nick} of the last room, so a reload can rejoin (the server keeps the score by device id)

export function lanApp(body, { el, load, save, device, takeJoin }) {
  let ws = null, st = null, view = null, key = "", off = 0, tries = 0, closed = false, retry = 0;
  let session = null; // {code, role, nick}
  const pad = el("div", "pad");
  body.replaceChildren(pad);
  const btn = (text, fn, cls = "big") => { const b = el("button", cls, text); b.type = "button"; b.onclick = fn; return b; };
  const say = (text) => { let p = pad.querySelector(".lanmsg"); if (!p) { p = el("p", "note lanmsg"); pad.prepend(p); } p.textContent = text; };
  const send = (o) => ws?.readyState === 1 && ws.send(JSON.stringify(o));
  const left = () => Math.max(0, Math.ceil((st.deadline - (Date.now() + off)) / 1000));

  // ---------- menu ----------
  function menu(msg = "") {
    stopWs(); st = null; view = null; key = "";
    const pending = takeJoin();
    let last = null;
    try { last = JSON.parse(load(KEY)); } catch {}
    const code = el("input"); code.maxLength = 4; code.placeholder = "CODE"; code.value = pending ?? ""; code.autocapitalize = "characters"; code.setAttribute("aria-label", "room code");
    const nick = el("input"); nick.maxLength = 16; nick.placeholder = "nickname"; nick.value = load("zd:lan:nick") ?? ""; nick.setAttribute("aria-label", "nickname");
    const go = (e) => { e?.preventDefault(); const c = code.value.trim().toUpperCase(), n = nick.value.trim(); if (!/^[A-Z]{4}$/.test(c)) return say("the code is 4 letters"); if (!n) return say("pick a nickname"); save("zd:lan:nick", n); start({ code: c, role: "player", nick: n }); };
    const form = el("form"); form.id = "f"; form.onsubmit = go;
    const joinBtn = el("button", "big", "join"); joinBtn.type = "submit";
    form.append(code, nick, joinBtn);
    pad.replaceChildren(
      el("p", "hud", "lan.exe: play Bugillion live with a class, a club or friends. Free."),
      ...(msg ? [el("p", "note lanmsg", msg)] : []),
      el("h3", "", "join a room"), form,
      el("h3", "", "host a room"), el("p", "note", "You get a 4-letter code to project. Players join on their phones."),
      btn("host a room", host),
      ...(last ? [el("h3", "", "last room"), btn(`rejoin ${last.code} as ${last.role}`, () => start(last), "")] : []),
    );
    (pending ? nick : code).focus();
  }

  async function host() {
    say("opening a room...");
    try {
      const token = await getToken(); // null while the gate is off
      const r = await fetch("/api/room", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device, token }), signal: AbortSignal.timeout(10000) });
      const j = await r.json();
      if (!r.ok) return say(j.error ?? "could not open a room");
      start({ code: j.code, role: "host" });
    } catch { say("could not open a room, try again"); }
  }

  // ---------- socket ----------
  function stopWs() { clearTimeout(retry); if (ws) { ws.onclose = ws.onmessage = ws.onopen = null; try { ws.close(); } catch {} } ws = null; }
  function start(s) {
    session = s; tries = 0; save(KEY, JSON.stringify(s));
    pad.replaceChildren(el("p", "note lanmsg", "connecting..."));
    connect();
  }
  function connect() {
    stopWs();
    ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/room/${session.code}/ws`);
    ws.onopen = () => { tries = 0; send({ t: "hello", device, nick: session.nick }); };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === "error") { if (!st) { save(KEY, ""); menu(m.error); } else say(m.error); }
      else if (m.t === "kicked") { save(KEY, ""); menu("the host removed you from the room"); }
      else if (m.t === "state") { off = m.now - Date.now(); st = m; render(); }
    };
    ws.onclose = () => {
      if (closed) return;
      if (!st) { save(KEY, ""); return menu("no such room, or it was closed"); }
      if (++tries > 6) return menu("connection lost");
      say("connection lost, reconnecting...");
      retry = setTimeout(connect, 1000 * tries);
    };
  }

  // ---------- views: each build returns update(st); the page is rebuilt only when the phase or prompt changes ----------
  function render() {
    const k = `${session.role}:${st.phase}:${st.idx}`;
    const host = session.role === "host", panic = st.mode === "panic" && (st.phase === "prompt" || st.phase === "reveal");
    if (k !== key || !view) { key = k; view = (panic ? (host ? panicHost : panicPlayer) : host ? hostView : playerView)(); }
    view(st);
  }
  const names = (ul) => (st) => ul.replaceChildren(...st.players.map((p) => el("li", p.connected ? "" : "off", p.nick)));
  const plainLine = (s) => (s.promptPlain ? [el("p", "plain", s.promptPlain)] : []); // sent during a prompt only
  const byLine = (s) => (s.promptBy ? [el("p", "pby", promptByLine(s.promptBy))] : []);
  const timerEl = () => { const t = el("div", "lantimer", ""); t.setAttribute("role", "timer"); return t; };

  function hostView() {
    const { phase } = st;
    const kick = (p) => { const b = btn("kick", () => send({ t: "kick", id: p.id }), "link"); b.setAttribute("aria-label", "kick " + p.nick); return b; };
    if (phase === "lobby") {
      const link = `zero.lookit.space/#join=${session.code}`;
      const list = el("ul", "lanlist"), count = el("p", "hud"), pick = el("select"); pick.setAttribute("aria-label", "day");
      const mode = el("select"); mode.setAttribute("aria-label", "mode");
      mode.append(new Option("classic: everyone answers", "classic"), new Option("panic: pass the token", "panic"));
      const about = el("p", "note");
      const explain = () => (about.textContent = mode.value === "panic" ? "one player holds the token. a new answer passes it on. whoever holds it when the hidden watchdog fires gets a kernel panic." : "everyone answers at once on a 25 second clock.");
      mode.onchange = explain; explain();
      const go = btn("START", () => send({ t: "start", day: pick.value, mode: mode.value }));
      pad.replaceChildren(el("p", "hud", "lan.exe: join on your phone with this code"), el("div", "lancode", session.code), el("p", "lanurl", link), count, list, el("h3", "", "mode"), mode, about, el("h3", "", "day"), pick, go, btn("close room", () => leave(), "link"));
      return (s) => {
        count.textContent = `${s.players.length} joined`;
        list.replaceChildren(...s.players.map((p) => { const li = el("li", p.connected ? "" : "off", p.nick); li.append(" ", kick(p)); return li; }));
        const was = pick.value;
        pick.replaceChildren(new Option("random finished day", "random"), ...s.days.slice().reverse().map((d) => new Option(`Bugillion #${d.number} (${d.day})`, d.day)));
        pick.value = [...pick.options].some((o) => o.value === was) ? was : "random";
        go.disabled = !s.players.length;
      };
    }
    if (phase === "prompt") {
      const hud = el("p", "hud"), q = el("p", "prompt lanbig"), t = timerEl(), n = el("p", "lanbig");
      pad.replaceChildren(hud, q, ...plainLine(st), ...byLine(st), t, n);
      return (s) => { hud.textContent = `Bugillion #${s.number}  |  prompt ${s.idx + 1}/${s.total}`; q.textContent = s.prompt; t.textContent = left(); n.textContent = `${s.answered} of ${s.players.filter((p) => p.connected).length} answered`; tickTimer(() => (t.textContent = left())); };
    }
    if (phase === "reveal") {
      return (s) => {
        const rows = el("table", "lanrows host");
        for (const r of s.rows) rows.append(row(el, r));
        const top = el("ol", "lantop"); top.append(...s.top.map((p) => el("li", "", `${p.nick}  ${p.score}`)));
        pad.replaceChildren(el("p", "hud", `prompt ${s.idx + 1}/${s.total}  |  ${s.prompt}`), ...byLine(s), rows, el("h3", "", "top 5"), top, btn(s.idx + 1 >= s.total ? "final standings" : "next", () => send({ t: "next" })));
      };
    }
    // done
    return (s) => {
      const ol = el("ol", "lantop");
      s.standings.forEach((p, i) => { const li = el("li", "", `${p.nick}  ${p.score}${panics(p)}`); li.append(el("div", "note", lanShare(s.number, i + 1, s.standings.length, s.mode))); ol.append(li); });
      pad.replaceChildren(el("p", "hud", `Bugillion #${s.number}  |  final standings`), ol, btn("close room", () => leave(), "link"));
    };
  }

  function playerView() {
    const { phase } = st;
    if (phase === "lobby") { const ul = el("ul", "lanlist"), u = names(ul); pad.replaceChildren(el("p", "hud", `in room ${session.code}`), el("p", "lanbig", "you are in. waiting for the host to start."), ul, btn("leave", () => leave(), "link")); return (s) => { u(s); }; }
    if (phase === "prompt") {
      const hud = el("p", "hud"), q = el("p", "prompt"), t = timerEl(), form = el("form"), inp = el("input"), ok = el("button", "big", "lock in"), state = el("p", "ps");
      form.id = "f"; inp.maxLength = 100; inp.autocomplete = "off"; inp.setAttribute("aria-label", "your answer"); ok.type = "submit";
      form.onsubmit = (e) => { e.preventDefault(); if (left() > 0) send({ t: "answer", guess: inp.value }); };
      form.append(inp, ok);
      pad.replaceChildren(hud, q, ...plainLine(st), ...byLine(st), t, form, state);
      inp.focus();
      let seeded = false;
      return (s) => {
        hud.textContent = `prompt ${s.idx + 1}/${s.total}`; q.textContent = s.prompt; t.textContent = left();
        if (!seeded && s.you?.guess) inp.value = s.you.guess; seeded = true; // a reconnect gets the player's own answer back
        state.textContent = s.you?.guess ? `locked in: ${s.you.guess} (you can still change it)` : "";
        tickTimer(() => { t.textContent = left(); });
      };
    }
    if (phase === "reveal") {
      return (s) => {
        const r = s.you?.row;
        const mine = el("p", "lanbig", r?.name ? `${r.name}: ${r.ring}, ${r.points} points${r.only ? " (only you!)" : ""}` : "no answer counted: 0 points");
        if (r?.name) mine.style.color = ringColor(r);
        pad.replaceChildren(el("p", "hud", `prompt ${s.idx + 1}/${s.total}  |  ${s.prompt}`), ...byLine(s), mine,
          ...(r?.credit ? [el("p", "credit", creditLine(r.credit))] : []),
          ...(r?.honeypot ? [el("p", "hnote", `${HONEY_MARK} honeypot: ${HONEY_NOTE}`)] : []),
          el("p", "ps", `rank ${s.you?.rank ?? "-"} of ${s.players.length}  |  ${s.you?.score ?? 0} points`), el("p", "note", "waiting for the host..."));
      };
    }
    return (s) => {
      const line = lanShare(s.number, s.you?.rank ?? 0, s.standings.length, s.mode);
      const copy = btn(navigator.share ? "share" : "copy result", async () => { try { navigator.share ? await navigator.share({ text: line }) : await navigator.clipboard.writeText(line); copy.textContent = "done"; } catch { copy.textContent = "could not copy"; } });
      pad.replaceChildren(el("p", "hud", `Bugillion #${s.number}  |  final`), el("p", "lanbig", `${s.you?.score ?? 0} points${panics(s.players.find((p) => p.id === s.you?.id) ?? {})}`), el("pre", "skshare", line), copy, btn("leave", () => leave(), "link"));
    };
  }

  const ringColor = (r) => (r.honeypot ? "var(--honey)" : `var(--t${r.tier})`);

  const panics = (p) => (p.panics === undefined ? "" : `  |  ${p.panics} kernel ${p.panics === 1 ? "panic" : "panics"}`);

  // ---------- panic mode: one token, a hidden watchdog. The server sends who holds it, never how long is left. ----------
  const nickOf = (s, id) => s.players.find((p) => p.id === id)?.nick ?? "-";
  const roundHud = (s) => `panic  |  Bugillion #${s.number}  |  prompt ${s.idx + 1}/${s.total}`;
  // The reveal: who panicked, the round's accepted answers with their rings, and the countdown to the next prompt.
  function revealParts(s) {
    const used = el("table", "lanrows");
    for (const h of s.round.used) {
      const tr = el("tr"), answer = el("td", "", h.name), ring = el("td", "", h.honeypot ? `${HONEY_MARK} ${h.ring}` : h.ring);
      ring.style.color = ringColor(h);
      if (h.credit) answer.append(el("div", "credit", creditLine(h.credit)));
      if (h.honeypot) ring.append(el("div", "hnote", HONEY_NOTE));
      tr.append(el("td", "", h.nick), answer, ring, el("td", "", h.points));
      used.append(tr);
    }
    const next = el("p", "note");
    const paintNext = () => (next.textContent = `${s.idx + 1 >= s.total ? "final standings" : "next prompt"} in ${left()}`);
    paintNext(); tickTimer(paintNext);
    return [s.round.used.length ? used : el("p", "note", "no answers this round."), next];
  }

  function panicHost() {
    if (st.phase === "prompt") {
      const q = el("p", "prompt lanbig"), who = el("p", "lanholder"), n = el("p", "lanbig");
      pad.replaceChildren(el("p", "hud", roundHud(st)), q, ...plainLine(st), ...byLine(st), el("p", "lanwatch", "watchdog armed"), who, n,
        el("h3", "", "players"), el("ul", "lanlist"));
      const list = pad.querySelector(".lanlist");
      return (s) => {
        q.textContent = s.prompt;
        who.textContent = `token: ${nickOf(s, s.round.holder)}`;
        n.textContent = `${s.round.accepted} accepted`;
        list.replaceChildren(...s.players.map((p) => { const li = el("li", p.connected ? "" : "off", p.nick); const k = btn("kick", () => send({ t: "kick", id: p.id }), "link"); k.setAttribute("aria-label", "kick " + p.nick); li.append(" ", k); return li; }));
      };
    }
    return (s) => {
      const top = el("ol", "lantop"); top.append(...s.top.map((p) => el("li", "", `${p.nick}  ${p.score}${panics(p)}`)));
      pad.replaceChildren(el("p", "hud", `${roundHud(s)}  |  ${s.prompt}`), ...byLine(s),
        el("p", "lanpanic", s.round.out ? `kernel panic: ${s.round.out.nick}` : "watchdog fired"), ...revealParts(s), el("h3", "", "top 5"), top);
    };
  }

  function panicPlayer() {
    if (st.phase === "prompt") {
      const q = el("p", "prompt"), who = el("p", "lanholder"), form = el("form"), inp = el("input"), ok = el("button", "big", "run");
      const msg = el("p", "bad lanmsg"), mine = el("p", "ps");
      msg.setAttribute("role", "alert");
      form.id = "f"; inp.maxLength = 100; inp.autocomplete = "off"; inp.setAttribute("aria-label", "your answer"); ok.type = "submit";
      ok.onmousedown = (e) => e.preventDefault(); // keep the input focused
      form.onsubmit = (e) => { e.preventDefault(); msg.textContent = ""; if (inp.value.trim()) send({ t: "answer", guess: inp.value }); inp.focus(); inp.select(); };
      form.append(inp, ok);
      pad.replaceChildren(el("p", "hud", roundHud(st)), q, ...plainLine(st), ...byLine(st), el("p", "lanwatch", "watchdog armed"), who, form, msg, mine);
      let turn = "";
      return (s) => {
        const me = s.round.holder === s.you?.id;
        q.textContent = s.prompt;
        who.textContent = me ? "you hold the token. type a new answer!" : `${nickOf(s, s.round.holder)} holds the token`;
        who.classList.toggle("me", me);
        mine.textContent = s.you?.hit ? `accepted: ${s.you.hit.name}, ${s.you.hit.ring}, +${s.you.hit.points}` : "";
        form.hidden = !me;
        // Only a pass (or an accepted answer) resets the box; someone joining or dropping must not wipe half-typed text.
        const now = `${s.round.accepted}:${s.round.holder}`;
        if (now !== turn) { turn = now; msg.textContent = ""; inp.value = ""; if (me) inp.focus(); }
      };
    }
    return (s) => {
      const out = s.round.out;
      pad.replaceChildren(el("p", "hud", `${roundHud(s)}  |  ${s.prompt}`), ...byLine(s),
        el("p", "lanpanic", !out ? "watchdog fired" : out.id === s.you?.id ? "kernel panic: you are out of this round" : `kernel panic: ${out.nick}`),
        el("p", "ps", `rank ${s.you?.rank ?? "-"} of ${s.players.length}  |  ${s.you?.score ?? 0} points`), ...revealParts(s));
    };
  }

  function row(el, r) {
    const tr = el("tr", r.name ? "" : "off"), ring = el("td", "", r.honeypot ? `${HONEY_MARK} ${r.ring}` : r.ring);
    if (r.name) ring.style.color = ringColor(r);
    if (r.honeypot) ring.append(el("div", "hnote", HONEY_NOTE));
    const answer = el("td", "", r.name ?? (r.guess ? `${r.guess} (no match)` : "no answer"));
    if (r.credit) answer.append(el("div", "credit", creditLine(r.credit)));
    tr.append(el("td", "", r.nick), answer, ring, el("td", "", r.points + (r.only ? " only you" : "")));
    return tr;
  }

  // One shared timer interval; each view re-arms it with its own paint function.
  let paint = null, iv = 0;
  function tickTimer(fn) { paint = fn; if (!iv) iv = setInterval(() => { if (paint && st?.deadline) paint(); }, 250); }

  function leave() { save(KEY, ""); menu(); }

  const onHash = () => { if (!st && !ws) menu(); }; // a new #join= link while the menu is open: refill the code (app.js has set it by now)
  addEventListener("hashchange", onHash);
  menu();
  return () => { removeEventListener("hashchange", onHash); closed = true; clearInterval(iv); stopWs(); };
}
