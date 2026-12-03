// Cloudflare Turnstile for the answer-list gate. Docs: developers.cloudflare.com/turnstile/get-started/client-side-rendering/
// verifyDevice() resolves true once /api/verify accepted a token, false when the gate is off or anything failed.

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let loading = null;
const loadApi = () =>
  (loading ??= new Promise((ok, no) => {
    if (window.turnstile) return ok();
    const s = document.createElement("script");
    s.src = SRC;
    s.async = true;
    s.onload = () => ok();
    s.onerror = () => { loading = null; no(new Error("turnstile script")); };
    document.head.append(s);
  }));

/** Runs the widget in a small box off to the side (it shows itself only if Cloudflare wants a click) and resolves a fresh token,
 *  or null when the gate is off. Throws when the widget fails. Tokens are single use. */
export async function getToken() {
  let box, id;
  try {
    const { turnstile: siteKey } = await fetch("/api/config").then((r) => r.json());
    if (!siteKey) return null;
    await loadApi();
    box = document.createElement("div");
    box.className = "ts-box";
    document.body.append(box);
    return await new Promise((ok, no) => {
      const t = setTimeout(() => no(new Error("timeout")), 60000);
      id = window.turnstile.render(box, {
        sitekey: siteKey,
        theme: "dark",
        appearance: "interaction-only",
        callback: (v) => { clearTimeout(t); ok(v); },
        "error-callback": () => { clearTimeout(t); no(new Error("widget")); },
      });
    });
  } finally {
    try { if (id != null) window.turnstile.remove(id); } catch { /* already gone */ }
    box?.remove();
  }
}

export async function verifyDevice(device) {
  try {
    const token = await getToken();
    if (!token) return false;
    const r = await fetch("/api/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device, token }), signal: AbortSignal.timeout(8000) });
    return r.ok;
  } catch {
    return false;
  }
}
