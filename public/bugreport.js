// bugreport.exe: "file a prompt". A player's prompt idea goes to the owner's inbox; nothing is shown to other players.
import { getToken } from "./turnstile.js";

export function bugreportApp(body, { el, load, save, post }) {
  const pad = el("div", "pad");
  body.replaceChildren(pad);
  const form = el("form", "report");
  form.autocomplete = "off";
  const field = (label, max, value = "") => {
    const l = el("label", "", label), i = el("input");
    i.type = "text";
    i.maxLength = max;
    i.value = value;
    l.append(i);
    form.append(l);
    return i;
  };
  const idea = field("prompt idea", 100);
  idea.placeholder = "Name a ...";
  idea.required = true;
  const examples = [1, 2, 3].map((n) => field(`example answer ${n} (optional)`, 40));
  const handle = field("your handle (optional)", 16, load("zd:handle") ?? "");
  const go = el("button", "big", "send");
  go.type = "submit";
  const status = el("p", "note");
  status.setAttribute("role", "status");
  form.append(go);
  pad.append(el("p", "hud", "file a prompt: what should Bugillion ask?"), el("p", "note", "good prompts have many right answers, from obvious to obscure. if yours runs, it can carry your handle."), form, status);

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (idea.value.trim().length < 3) return (status.textContent = "a few more words, please.");
    go.disabled = true;
    status.textContent = "sending...";
    try {
      const token = await getToken(); // null while the Turnstile gate is off
      const r = await post("/api/idea", { idea: idea.value, examples: examples.map((x) => x.value), handle: handle.value.trim(), token });
      const j = await r.json().catch(() => ({}));
      save("zd:handle", handle.value.trim());
      if (r.ok) {
        for (const i of [idea, ...examples]) i.value = "";
        status.textContent = "filed. thanks.";
      } else status.textContent = j.error ?? "that did not go through. try again.";
    } catch { status.textContent = "that did not go through. try again."; }
    go.disabled = false;
  };
}
