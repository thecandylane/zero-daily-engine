// board.exe: the four leaderboards for today's Bugillion, and the join form. Only players who joined are ever shown.
// The server sends the rows (and holds them back while this device is mid-run); this file only draws them.
import { verifyDevice } from "./turnstile.js";
import { BADGES, badgeOf, badgeSvg } from "./badges.js";

const TABS = [["today", "today", "score"], ["week", "week", "points"], ["streak", "streak", "days"], ["all", "all time", "points"], ["box", "box", "points"]];
const REL = "nofollow ugc noopener noreferrer";

/** A link as a short label ("github"), https only, safe attributes. Anything else shows nothing. */
export function linkNode(el, link) {
  if (!link || typeof link.href !== "string" || !link.href.startsWith("https://") || !link.label) return null;
  const a = el("a", "", link.label);
  a.href = link.href; a.target = "_blank"; a.rel = REL;
  return a;
}

/** A badge as a small button: pixel art, with the name and rule on hover (title) and on tap or focus (the note under the list). */
export function badgeNode(el, b, say) {
  const def = badgeOf(b.id);
  if (!def) return null;
  const n = el("button", "bdg");
  n.type = "button";
  const text = `${def.name}${b.id === "rooted" && b.level >= 2 ? " (gold, 30 days)" : ""}: ${def.rule}`;
  n.title = text;
  n.setAttribute("aria-label", text);
  n.innerHTML = badgeSvg(b.id, b.level, 16);
  n.onclick = () => say(text);
  return n;
}

export function boardApp(body, deps) {
  const { el, device, open } = deps;
  const pad = el("div", "pad brd");
  body.replaceChildren(pad);
  let closed = false, tab = "today", gen = 0, verified = false;

  const get = (path) => fetch(path, { signal: AbortSignal.timeout(8000) });
  const post = (path, b) => fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device, ...b }), signal: AbortSignal.timeout(8000) });
  const button = (text, onclick, cls = "") => { const b = el("button", cls, text); b.type = "button"; b.onclick = onclick; return b; };

  const tabs = el("div", "tabs");
  tabs.setAttribute("role", "tablist");
  const list = el("div", "blist");
  list.setAttribute("aria-live", "polite");
  const bnote = el("p", "note");
  bnote.setAttribute("role", "status");
  const say = (t) => { bnote.textContent = t; };
  const boxNote = el("p", "note", "box: this week's Exploitle trial, ranked by score (hints cost 25%), then by solve time. Scores are worked out on the server. Past weeks are not ranked.");
  boxNote.hidden = true;
  const rule = el("p", "note", `board scores: the three answers every prompt lists under "you could have said" score 0 here, for everyone. your own result keeps its real score.`);
  const profile = el("div", "bprofile");
  const legend = el("div", "legend");
  legend.append(el("h3", "", "badges"));
  for (const b of BADGES) {
    const li = el("p", "lg");
    const art = el("span", "ga");
    art.innerHTML = badgeSvg(b.id, 1, 18);
    li.append(art, el("b", "", b.name), ` ${b.rule}`);
    legend.append(li);
  }
  pad.append(el("h3", "", "board.exe"), tabs, list, bnote, boxNote, rule, profile, legend);

  for (const [id, label] of TABS) {
    const b = el("button", "", label);
    b.type = "button";
    b.setAttribute("role", "tab");
    b.dataset.tab = id;
    b.onclick = () => { tab = id; paintTabs(); load(); };
    tabs.append(b);
  }
  const paintTabs = () => tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));

  function row(r, unit, mine) {
    const li = el("li", mine ? "me" : "");
    li.append(el("span", "rk", `#${r.rank}`), el("span", "hd", r.handle + (mine ? " (you)" : "")));
    const bd = el("span", "bds");
    for (const b of r.badges ?? []) { const n = badgeNode(el, b, say); if (n) bd.append(n); }
    const a = linkNode(el, r.link);
    const extra = r.solved !== undefined ? ` \u00b7 ${r.solved} solved \u00b7 ${r.minutes}m` : "";
    li.append(bd, a ?? el("span"), el("span", "vl", `${r.value} ${unit}${extra}`));
    return li;
  }

  async function load() {
    const my = ++gen;
    boxNote.hidden = tab !== "box";
    bnote.textContent = "";
    list.replaceChildren(el("p", "note", "loading..."));
    let d;
    try {
      const r = await get(`/api/board?b=${tab}&device=${encodeURIComponent(device)}`);
      if (!r.ok) throw new Error(r.status);
      d = await r.json();
    } catch { if (!closed && my === gen) list.replaceChildren(el("p", "note", "could not load the board. try another tab, or reopen this window.")); return; }
    if (closed || my !== gen) return;
    if (d.hold) {
      list.replaceChildren(el("p", "", "a run is open on this device. the boards show when you finish today's run."), button("back to the run", () => open("bugillion")));
      return;
    }
    const unit = TABS.find((t) => t[0] === tab)[2];
    const ol = el("ol", "");
    ol.setAttribute("aria-label", `${tab} board`);
    for (const r of d.rows) ol.append(row(r, unit, d.me?.handle === r.handle));
    const m = d.me;
    // Your own row and rank when you are outside the top 20 (or the cached list is a minute behind).
    if (m?.rank !== undefined && !d.rows.some((r) => r.handle === m.handle)) {
      if (m.rank > d.rows.length + 1) ol.append(el("li", "gap", "..."));
      ol.append(row({ rank: m.rank, handle: m.handle, link: m.link, value: m.value, badges: m.badges, solved: m.solved, minutes: m.minutes }, unit, true));
    }
    list.replaceChildren(d.rows.length ? ol : el("p", "note", "no one yet"), ...(d.rows.length ? [] : [ol]));
    // A box score waits for today's human check: run it once, then look again.
    if (tab === "box" && m?.verify && !verified) {
      verified = true;
      list.append(el("p", "note", "checking you are human so your box score can enter the board..."));
      verifyDevice(device).then((ok) => { if (ok && !closed) load(); });
    } else if (m && m.rank === undefined) list.append(el("p", "note", tab === "streak" ? "you have no live streak. finish today's run to start one." : tab === "box" ? "you are not on this board yet. solve an objective of this week's Exploitle trial." : "you are not on this board yet. finish today's run."));
  }

  // ---------- profile: join, change, leave ----------
  function form(me) {
    const f = el("form", "report");
    f.autocomplete = "off";
    const h = el("input"), l = el("input");
    for (const [i, name, max, ph] of [[h, "handle", 20, "handle (3-20: letters digits _ . -)"], [l, "link", 200, "link (optional): github, linkedin, x, gitlab, ..."]]) {
      i.type = name === "link" ? "url" : "text"; i.maxLength = max; i.placeholder = ph; i.setAttribute("aria-label", name);
      i.autocapitalize = "off"; i.spellcheck = false;
    }
    h.value = me?.handle ?? "";
    l.value = me?.link ?? "";
    const say = el("p", "note");
    say.setAttribute("role", "status");
    const go = el("button", "", me ? "save" : "join the board");
    go.type = "submit";
    f.append(h, l, go, say);
    f.onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true;
      say.textContent = "saving...";
      try {
        const b = { handle: h.value.trim(), link: l.value.trim() };
        let r = await post("/api/board/join", b);
        // The human check, once: run the Turnstile widget (invisible unless Cloudflare wants a click), then ask again.
        if (r.status === 403 && (await r.clone().json().catch(() => ({}))).error === "verify") {
          say.textContent = "checking you are human...";
          if (await verifyDevice(device)) r = await post("/api/board/join", b);
          else { say.textContent = "the human check did not pass. try again."; return; }
        }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) { say.textContent = j.error ?? "that did not work. try again."; return; }
        await paintProfile();
        load();
      } catch { say.textContent = "network error. try again."; }
      finally { go.disabled = false; }
    };
    return f;
  }

  async function paintProfile() {
    let me = null;
    try {
      const r = await get(`/api/board/me?device=${encodeURIComponent(device)}`);
      me = r.ok ? await r.json() : null;
    } catch { /* offline: show the form */ }
    if (closed) return;
    profile.replaceChildren();
    if (me?.joined) {
      const who = el("p", "", `you are on the board as ${me.handle}.`);
      const edit = form(me);
      const leave = button("leave the board", async () => {
        if (!confirm("Leave the board? Your profile and all your board rows are deleted. You can join again tomorrow.")) return;
        try { await post("/api/board/leave", {}); } catch { return; }
        await paintProfile();
        load();
      });
      const mine = el("p", "bds");
      for (const b of me.badges ?? []) { const n = badgeNode(el, b, say); if (n) mine.append(n); }
      profile.append(el("h3", "", "your profile"), who, ...(mine.childElementCount ? [mine] : []), edit, el("p", "note", "handle and link can change once per UTC day."), leave);
    } else {
      profile.append(
        el("h3", "", "put your handle on the board"),
        el("p", "", "Public: the handle you choose, an optional link, and your board scores. Nothing else, and only players who join are ever shown."),
        el("p", "note", "This profile belongs to this browser. Another device, or cleared site data, starts a new one. Your handle is yours alone (case does not matter)."),
        form(null),
      );
    }
  }

  paintTabs();
  paintProfile();
  load();
  return () => { closed = true; };
}
