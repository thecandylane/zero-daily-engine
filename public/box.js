// exploitle.exe: the window around "the box". The shell is in box-logic.js; answers and fix checks are the Worker's (src/trial.ts).
import { HINT_COST, apply, boot, complete, namesIn, resolve, run, scoreOf, trialShare } from "./box-logic.js";

const TAPS = ["help", "ls", "cd", "cat", "grep", "find", "ps", "netstat", "last", "crontab -l", "sha256sum", "base64 -d", "chmod", "kill", "mv", "rm", "man", "-a", "-l", "|"];
const WIDE = /^\s*(sudo\s+)?(help|ls|ps|netstat|ss|who|last|find)\b/; // column output scrolls sideways instead of wrapping
const MAX_ACTIONS = 200; // the Worker's cap (src/trial.ts)

export function exploitleApp(body, deps) {
  const { el, lockCard, onUnlocked } = deps;
  const pad = el("div", "pad box");
  body.replaceChildren(pad);
  let closed = false, tick = 0, want = null, gen = 0;

  async function open(n) {
    want = n;
    const my = ++gen;
    clearInterval(tick);
    pad.replaceChildren(el("p", "note", "booting the box..."));
    let r, d;
    try {
      r = await fetch(`/api/trial?device=${encodeURIComponent(deps.device)}${n === null ? "" : `&n=${n}`}`, { signal: AbortSignal.timeout(8000) });
      d = await r.json();
    } catch { r = null; }
    if (closed || my !== gen) return;
    const back = () => button("this week's trial", () => open(null));
    if (r?.status === 402) return pad.replaceChildren(lockCard("Past trials come with the one-time unlock. This week's trial is free."), back());
    if (r?.status === 404 && n === null && d?.error === "no such trial") {
      return pad.replaceChildren(el("p", "note", "No Exploitle trial is available."));
    }
    if (!r?.ok) return pad.replaceChildren(el("p", "note", "could not load the trial."), button("try again", () => open(n)), ...(n === null ? [] : [back()]));
    show(d, n !== null && n !== d.current);
  }

  function button(text, onclick, cls = "") {
    const b = el("button", cls, text);
    b.type = "button"; b.onclick = onclick;
    return b;
  }

  function show(d, past) {
    const t = d.trial, key = `zd:box:${t.n}:${past ? "past" : d.week}`;
    let st = { start: 0, end: 0, solved: {}, hints: {}, htext: {}, lessons: {}, actions: [], history: [], score: null };
    try {
      const saved = { ...st, ...JSON.parse(deps.load(key)) };
      // a damaged save would crash the replay below: start clean instead
      if (Array.isArray(saved.actions) && Array.isArray(saved.history) && [saved.solved, saved.hints, saved.htext, saved.lessons].every((x) => x && typeof x === "object")) st = saved;
    } catch {}
    const persist = () => deps.save(key, JSON.stringify(st));
    // The first action also starts the server's clock for the board (first start wins there; a failure changes nothing here).
    const started = () => { if (!st.start) { st.start = Date.now(); deps.post("/api/trial/start", { trial: t.n }).catch(() => {}); } };
    const replay = () => { const s = boot(t.machine); return st.actions.every((a) => !apply(s, a)) ? s : null; };
    let machine = replay();
    if (!machine) { st.actions = []; machine = boot(t.machine); } // the trial changed since it was saved
    let cwd = "/root", at = st.history.length;

    // ---------- header ----------
    const head = el("div", "");
    head.append(el("h3", "", past ? `Trial #${t.n}: ${t.title}` : `Week ${d.week} · trial #${t.n}: ${t.title}`));
    if (!past && d.replay) head.append(el("p", "note", `No new trial is written for week ${d.week} yet, so this week replays trial #${t.n}.`));
    head.append(el("p", "", t.intro), el("p", "note", "New to terminals? Type help, or tap the buttons under the screen. Every objective has three hints."));
    if (past) head.append(button("this week's trial", () => open(null)));
    else if (d.past.length) { const p = el("p", "row"); p.append("past trials:", ...d.past.map((n) => button(`#${n}`, () => open(n)))); head.append(p); }
    const status = el("p", "hud");

    // ---------- terminal ----------
    const term = el("div", "term"), screen = el("div", "tout"), form = el("form", "tline"), ps = el("label", "tps"), input = el("input", "");
    screen.setAttribute("role", "log"); screen.setAttribute("aria-label", "terminal output"); screen.tabIndex = 0;
    input.id = `tin-${t.n}`; ps.htmlFor = input.id;
    for (const [k, v] of [["autocomplete", "off"], ["autocapitalize", "off"], ["autocorrect", "off"], ["spellcheck", "false"], ["enterkeyhint", "go"], ["maxlength", "300"], ["aria-label", "command"]]) input.setAttribute(k, v);
    const go = el("button", "", "run"); go.type = "submit";
    form.append(ps, input, go);
    term.append(screen, form);
    const print = (text, cls = "") => {
      screen.append(el("pre", cls, text));
      while (screen.childElementCount > 200) screen.firstElementChild.remove();
      screen.scrollTop = screen.scrollHeight;
    };
    const prompt = () => (ps.textContent = `root@${machine.host}:${cwd === "/root" ? "~" : cwd}#`);

    // ---------- tap bar: build a command without a keyboard ----------
    const cmds = el("div", "tbtns"), names = el("div", "tbtns tnames");
    cmds.setAttribute("role", "group"); cmds.setAttribute("aria-label", "commands");
    names.setAttribute("role", "group"); names.setAttribute("aria-label", "files here");
    const lastWord = () => /[^\s|]*$/.exec(input.value)[0];
    const setLine = (v) => { input.value = v; paintNames(); };
    const spaced = () => (input.value && !input.value.endsWith(" ") ? input.value + " " : input.value);
    cmds.append(...TAPS.map((c) => button(c, () => setLine(spaced() + c + " "))),
      button("erase", () => setLine(input.value.replace(/\S*\s*$/, ""))), button("run", () => form.requestSubmit(), "trun"));
    function paintNames() {
      const word = lastWord(), dir = word.slice(0, word.lastIndexOf("/") + 1);
      const list = namesIn(machine, resolve(cwd, dir || "."));
      names.replaceChildren(...["../", ...list].map((n) => button(n, () => {
        const w = lastWord(), head = w.includes("/") || !input.value || input.value.endsWith(" ") ? input.value.slice(0, input.value.length - w.length) : spaced();
        setLine(head + (w.includes("/") ? dir : "") + n + (n.endsWith("/") ? "" : " "));
      })));
    }

    function exec(line) {
      print(`${ps.textContent} ${line}`, "tcmd");
      if (!line.trim()) return;
      started();
      st.history = [...st.history, line].slice(-100); at = st.history.length;
      const r = run(machine, line, { cwd, history: st.history });
      cwd = r.cwd;
      if (r.clear) screen.replaceChildren();
      else if (r.out) print(r.out, (r.err ? "terr " : "") + (WIDE.test(line) && !r.err ? "twide" : ""));
      if (r.reset) { machine = boot(t.machine); st.actions = []; cwd = "/root"; }
      else if (r.actions.length) {
        st.actions.push(...r.actions);
        if (st.actions.length > MAX_ACTIONS) print("too many changes to check. Type reset.", "terr");
        else checkFixes();
      }
      persist(); prompt(); paint();
    }
    form.onsubmit = (e) => { e.preventDefault(); const v = input.value; input.value = ""; exec(v); paintNames(); };
    input.oninput = paintNames;
    input.onkeydown = (e) => {
      // Tab completes only when there is something to complete, so keyboard users can still tab out of an empty line.
      if (e.key === "Tab" && !e.shiftKey && input.value) {
        const c = complete(machine, input.value, cwd);
        if (c.line === input.value && c.options.length < 2) return;
        e.preventDefault();
        if (c.line === input.value) print(c.options.join("  "));
        setLine(c.line);
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        at = Math.max(0, Math.min(st.history.length, at + (e.key === "ArrowUp" ? -1 : 1)));
        setLine(st.history[at] ?? "");
      } else if (e.key === "l" && e.ctrlKey) { e.preventDefault(); screen.replaceChildren(); }
    };

    // ---------- objectives ----------
    const list = el("ol", "objs"), rows = new Map();
    async function post(payload) {
      const r = await deps.post("/api/trial/answer", { trial: t.n, ...payload });
      if (r.status === 402) pad.replaceChildren(lockCard("Past trials come with the one-time unlock."), button("this week's trial", () => open(null)));
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      if (j.score) { st.score = j.score; persist(); } // a joined device: the board's score, which this page shows
      return j;
    }
    // Hint k of an objective comes from the server (it counts the hint for the board). Texts are kept in the saved progress.
    async function hintText(id, k) {
      const r = await deps.post("/api/trial/hint", { trial: t.n, objective: id, k });
      if (!r.ok) throw new Error(r.status);
      return (await r.json()).hint;
    }
    function solve(id, lesson) {
      if (Object.hasOwn(st.solved, id)) return;
      started();
      st.solved[id] = st.hints[id] ?? 0; st.lessons[id] = lesson;
      if (Object.keys(st.solved).length === t.objectives.length) st.end = Date.now();
      persist();
      print(`[solved] ${t.objectives.find((o) => o.id === id)?.title}`, "tok");
      rows.get(id)?.paint(); paint();
    }
    async function checkFixes(say = false) {
      try {
        const r = await post({ actions: st.actions });
        const fresh = r.solved.filter((x) => !Object.hasOwn(st.solved, x.id));
        for (const x of fresh) solve(x.id, x.lesson);
        for (const n of r.notes) print(n, "terr");
        if (say && !fresh.length && !r.notes.length) print("nothing new is fixed yet.");
      } catch { print("could not reach the server to check the fix. Open the objective and press check.", "terr"); }
    }
    for (const [i, o] of t.objectives.entries()) {
      const li = el("li", ""), det = el("details", ""), sum = el("summary", ""), inner = el("div", "obody");
      const hints = el("ol", "ohints"), msg = el("p", "note"), lesson = el("p", "olesson"), acts = el("div", "");
      msg.setAttribute("role", "status");
      const hintBtn = button("", async () => {
        started();
        const k = Math.min(o.hintCount, (st.hints[o.id] ?? 0) + 1);
        hintBtn.disabled = true;
        try {
          (st.htext[o.id] ??= [])[k - 1] = await hintText(o.id, k);
          st.hints[o.id] = k;
          persist();
          msg.textContent = "";
        } catch { msg.textContent = "could not reach the server for the hint. try again."; }
        hintBtn.disabled = false;
        paintRow();
      });
      if (o.kind === "fix") acts.append(el("p", "note", "Fix this on the machine, in the terminal. It is checked after each change."), button("check", () => checkFixes(true)));
      else {
        const f = el("form", "uf"), send = el("button", "", "answer");
        send.type = "submit";
        let read;
        if (o.kind === "choice") {
          f.className = "ochoices";
          for (const [k, text] of Object.entries(o.choices)) {
            const label = el("label", ""), c = el("input", ""); c.type = "checkbox"; c.value = k;
            label.append(c, `${k}. ${text}`); f.append(label);
          }
          read = () => [...f.querySelectorAll("input:checked")].map((c) => c.value).join(" ");
        } else {
          const a = el("input", "");
          for (const [k, v] of [["autocomplete", "off"], ["autocapitalize", "off"], ["autocorrect", "off"], ["spellcheck", "false"], ["maxlength", "100"], ["aria-label", `answer: ${o.title}`]]) a.setAttribute(k, v);
          f.append(a);
          read = () => a.value.trim();
        }
        f.append(send);
        f.onsubmit = async (e) => {
          e.preventDefault();
          const answer = read();
          if (!answer || send.disabled) return;
          started(); persist();
          send.disabled = true; msg.textContent = "checking...";
          try {
            const r = await post({ objective: o.id, answer });
            msg.textContent = r.correct ? "correct." : "not that. look again.";
            if (r.correct) solve(o.id, r.lesson);
          } catch { msg.textContent = "could not reach the server. try again."; }
          send.disabled = false;
        };
        acts.append(f);
      }
      function paintRow() {
        const done = Object.hasOwn(st.solved, o.id), used = st.hints[o.id] ?? 0;
        sum.textContent = `${done ? "[x]" : "[ ]"} ${i + 1}. ${o.title} · ${o.level} · ${o.points}`;
        li.className = done ? "done" : "";
        hints.replaceChildren(...(st.htext[o.id] ?? []).slice(0, used).map((h) => el("li", "", h)));
        hintBtn.textContent = `hint ${used + 1} of ${o.hintCount} (costs ${HINT_COST * 100}%)`;
        hintBtn.hidden = done || used >= o.hintCount;
        acts.hidden = done;
        lesson.hidden = !done;
        lesson.textContent = done ? `in real life: ${st.lessons[o.id] ?? ""}` : "";
      }
      inner.append(el("p", "", o.ask), acts, msg, hints, hintBtn, lesson);
      det.append(sum, inner); li.append(det); list.append(li);
      rows.set(o.id, { paint: paintRow, det });
      paintRow();
    }
    const first = t.objectives.find((o) => !Object.hasOwn(st.solved, o.id));
    if (first) rows.get(first.id).det.open = true;

    // ---------- score, share, start over ----------
    const share = el("pre", "share"), shareBtn = button("", async () => {
      try {
        navigator.share ? await navigator.share({ text: share.textContent }) : await navigator.clipboard.writeText(share.textContent);
        shareBtn.textContent = "done";
      } catch { shareBtn.textContent = "select the text to copy"; }
    }, "big");
    const end = el("div", "");
    let sure = false;
    const over = button("start over", () => {
      if (!sure) { sure = true; over.textContent = "erase this trial's progress? press again"; return; }
      deps.save(key, ""); clearInterval(tick); show(d, past);
    }, "link");
    end.append(share, shareBtn, over);
    const elapsed = () => (st.start ? (st.end || Date.now()) - st.start : 0);
    // A joined device shows the server's score (the same one the board ranks); anyone else the page's own sum.
    const scored = () => st.score ?? scoreOf(t.objectives, st.solved, elapsed());
    function status_() {
      const r = { ...scored(), solved: Object.keys(st.solved).length };
      status.textContent = `score ${r.total}  |  ${r.solved}/${t.objectives.length} solved  |  ${r.minutes}m` + (st.end ? `  |  case closed, time bonus ${r.bonus}` : "");
    }
    function paint() {
      status_();
      const some = Object.keys(st.solved).length > 0, text = some ? trialShare(t.n, t.objectives, st.solved, elapsed(), st.score) : "";
      share.hidden = shareBtn.hidden = !some;
      if (share.textContent !== text) { share.textContent = text; shareBtn.textContent = navigator.share ? "share" : "copy result"; }
    }

    pad.replaceChildren(head, status, term, cmds, names, el("h3", "", "objectives"), list, end);
    clearInterval(tick);
    tick = setInterval(status_, 15000);
    print(`${machine.host}: practice machine, everything is simulated.\nType help for the commands, or start with: cat README.txt`);
    prompt(); paint(); paintNames();
    // A save from before hints moved to the server has a count but no texts: ask again (the server counts the highest hint once).
    for (const o of t.objectives) {
      for (let k = (st.htext[o.id] ?? []).length + 1; k <= (st.hints[o.id] ?? 0) && !Object.hasOwn(st.solved, o.id); k++) hintText(o.id, k).then((h) => { (st.htext[o.id] ??= [])[k - 1] = h; persist(); rows.get(o.id)?.paint(); }).catch(() => {});
    }
    if (st.actions.length) checkFixes(); // a check that never reached the server is sent again
  }

  const off = onUnlocked(() => open(want));
  open(null);
  return () => { closed = true; clearInterval(tick); off(); };
}
