// sus.exe: eight messages a day, call each one phish or legit. The labels stay on the Worker; the answer comes back after each call.
import { HIRE_URL, susShare } from "./pure.js";

// The window's stop function must come back at once, so the fetch runs inside run().
export function susApp(body, deps) {
  let stop = null, closed = false;
  run(body, deps).then((s) => { stop = s; if (closed) s?.(); });
  return () => { closed = true; stop?.(); };
}

async function run(body, { el, load, save, device }) {
  const pad = el("div", "pad");
  body.replaceChildren(pad);
  pad.append(el("p", "note", "loading..."));
  let d;
  try {
    const r = await fetch("/api/sus/today");
    d = r.ok ? await r.json() : null;
  } catch { d = null; }
  if (!d) { pad.replaceChildren(el("p", "note", "No sus.exe today yet. Come back at 00:00 UTC.")); return; }

  const key = `zd:sus:${d.day}`;
  let st = { done: [] }; // done[i] = {call, correct, label, tells}, in card order
  try { st = JSON.parse(load(key)) || st; } catch {}
  const persist = () => save(key, JSON.stringify(st));

  const hud = el("p", "hud"), card = el("div", "suscard"), out = el("div"), acts = el("div", "susacts");
  const phish = el("button", "big", "PHISH (p)"), legit = el("button", "big", "LEGIT (l)");
  phish.type = legit.type = "button";
  acts.append(phish, legit);
  pad.replaceChildren(hud, card, acts, out);

  const score = () => st.done.filter((x) => x.correct).length;
  function paint() {
    const i = st.done.length;
    if (i >= d.items.length) return finish();
    hud.textContent = `sus.exe #${d.number}  |  message ${i + 1}/8  |  ${score()}/${i} right`;
    const m = d.items[i];
    // textContent only: message text is shown as text, never parsed as HTML.
    card.replaceChildren(el("div", "susfrom", `${m.kind} · from: ${m.from}`), ...(m.subject ? [el("div", "sussub", m.subject)] : []), el("p", "susbody", m.body), ...(m.url ? [el("div", "susurl", m.url)] : []));
    acts.hidden = false;
  }
  let busy = false;
  async function call(c) {
    const i = st.done.length;
    if (busy || i >= d.items.length) return;
    busy = true; acts.hidden = true;
    try {
      const r = await fetch("/api/sus/answer", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ day: d.day, id: d.items[i].id, call: c, device }), signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw 0;
      const a = await r.json();
      st.done.push({ call: c, ...a }); persist();
      reveal(a, i);
    } catch { out.replaceChildren(el("p", "note", "could not reach the server, try again")); acts.hidden = false; busy = false; }
  }
  function reveal(a, i) {
    const next = el("button", "big", i + 1 >= d.items.length ? "results" : "next"); next.type = "button";
    next.onclick = () => { out.replaceChildren(); busy = false; paint(); };
    hud.textContent = `sus.exe #${d.number}  |  message ${i + 1}/8  |  ${score()}/${i + 1} right`;
    out.replaceChildren(el("p", a.correct ? "susok" : "susno", `${a.correct ? "right" : "wrong"}: it was ${a.label}`), el("ul", "", ""), next);
    out.querySelector("ul").append(...a.tells.map((t) => el("li", "", t)));
    next.focus();
  }
  function finish() {
    const right = st.done.map((x) => x.correct), text = susShare(d.number, right);
    hud.textContent = `sus.exe #${d.number}  |  done  |  ${score()}/8`;
    card.replaceChildren(el("p", "", `You got ${score()} of 8. A new set is up at 00:00 UTC.`), el("pre", "skshare", text));
    acts.hidden = true; busy = true;
    const share = el("button", "big", navigator.share ? "share" : "copy result"); share.type = "button";
    share.onclick = async () => { try { navigator.share ? await navigator.share({ text }) : await navigator.clipboard.writeText(text); share.textContent = "done"; } catch { share.textContent = "could not copy"; } };
    out.replaceChildren(share);
    if (HIRE_URL) { const p = el("p", "note", "run an office? "), a = el("a", "", "a free 15-min security checkup"); a.href = HIRE_URL; a.target = "_blank"; a.rel = "noopener"; p.append(a); out.append(p); }
  }
  const onKey = (e) => {
    if (!body.isConnected || e.ctrlKey || e.metaKey || e.altKey || acts.hidden || e.target.closest?.("input,textarea,select,[contenteditable]") || !body.closest(".win")?.classList.contains("on")) return;
    if (e.key === "p") call("phish"); else if (e.key === "l") call("legit");
  };
  phish.onclick = () => call("phish"); legit.onclick = () => call("legit");
  addEventListener("keydown", onKey);
  paint();
  return () => removeEventListener("keydown", onKey);
}
