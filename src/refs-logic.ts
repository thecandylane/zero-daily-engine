// ref-radar (ref.lookit.space) search, shaped for GET /api/refs. The page cannot call the site (no CORS).
// Search: GET https://ref.lookit.space/api/search?q= -> { hits: [[id, score], ...] }.
// A ref's name and one-line why: GET https://ref.lookit.space/r/<idpath>.json (title, why, url).
// The public page is https://ref.lookit.space/ref/<idpath>/ where idpath turns the first colon into a slash.
// shortcut: link: and tool: pages append a hash we do not recompute, so those ids use the record's https url or drop. Upgrade if a result is one of them.

export const REF_SITE = "https://ref.lookit.space";
export const REF_LIMIT = 10;
export const REF_QUERY_MAX = 80;

export type RefHit = { id: string; url: string; name: string; why?: string };

const ID_RE = /^[a-z0-9][a-z0-9_-]*:[A-Za-z0-9._~+-]+(?:\/[A-Za-z0-9._~+-]+)*$/i;
const LINK_HOSTS = new Set(["ref.lookit.space", "github.com", "gitlab.com", "codeberg.org"]);

function safeRefUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 2048 || !/^https:\/\/\S+$/.test(raw)) return null;
  try {
    const url = new URL(raw);
    return LINK_HOSTS.has(url.host) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/** Trimmed search text, 1 to 80 characters, or null. */
export function cleanRefQuery(raw: unknown): string | null {
  if (typeof raw !== "string" || /[\u0000-\u001f\u007f-\u009f]/.test(raw)) return null;
  const q = raw.trim();
  return q.length >= 1 && q.length <= REF_QUERY_MAX ? q : null;
}

/** An upstream ref id we are willing to echo, or null. */
export function cleanRefId(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 200 || !ID_RE.test(raw)) return null;
  if (raw.split(/[:/]/).some((p) => p === "." || p === "..")) return null;
  return raw;
}

/** Page path for ids whose public page is `/ref/<kind>/<rest>/`. Null for link: and tool:. */
export function refIdPath(id: string): string | null {
  if (!cleanRefId(id) || /^(link|tool):/i.test(id)) return null;
  const i = id.indexOf(":");
  return id.slice(0, i) + "/" + id.slice(i + 1);
}

export function refPageUrl(id: string): string | null {
  const path = refIdPath(id);
  return path ? `${REF_SITE}/ref/${path}/` : null;
}

function oneLine(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > max ? t.slice(0, max) : t;
}

/** One search hit plus its record (null when the record did not load). */
export function mapRefHit(idRaw: unknown, record: unknown): RefHit | null {
  const id = cleanRefId(idRaw);
  if (!id) return null;
  const rec = record && typeof record === "object" ? (record as Record<string, unknown>) : null;
  const url = refPageUrl(id) ?? safeRefUrl(rec?.url);
  if (!url) return null;
  const name = oneLine(rec?.title, 120) ?? id.slice(id.lastIndexOf("/") + 1);
  const why = oneLine(rec?.why, 300);
  return { id, url, name, ...(why ? { why } : {}) };
}

/** Upstream search JSON. Null when `hits` is missing. At most 10 hits, in upstream order. */
export function mapRefSearch(body: unknown, record: (id: string) => unknown): RefHit[] | null {
  if (!body || typeof body !== "object" || !Array.isArray((body as { hits?: unknown }).hits)) return null;
  const out: RefHit[] = [];
  const seen = new Set<string>();
  for (const row of (body as { hits: unknown[] }).hits) {
    if (out.length >= REF_LIMIT) break;
    const id = Array.isArray(row) ? cleanRefId(row[0]) : null;
    if (!id || seen.has(id)) continue;
    const hit = mapRefHit(id, record(id));
    if (!hit) continue;
    seen.add(id);
    out.push(hit);
  }
  return out;
}

export type RefFetch = (url: string, init: { signal: AbortSignal; redirect: "manual" }) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/** Search and enrich the top hits within a shared time budget. */
export async function loadRefs(q: string, fetchImpl: RefFetch, signal: AbortSignal): Promise<{ hits: RefHit[]; down?: true; partial?: true }> {
  const read = async (path: string) => {
    const r = await fetchImpl(REF_SITE + path, { signal, redirect: "manual" });
    if (!r.ok) throw new Error("ref-radar request failed");
    return r.json();
  };

  try {
    const body = await read(`/api/search?q=${encodeURIComponent(q)}`);
    const hits = mapRefSearch(body, () => null);
    if (!hits) return { hits: [], down: true };

    // A record that fails or is slow leaves its hit bare (id and link); the reply is then marked partial and not cached.
    let partial = false;
    const enriched = await Promise.all(hits.map(async (hit) => {
      try {
        const record = await read(`/r/${refIdPath(hit.id)}.json`);
        if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error("invalid ref-radar record");
        return mapRefHit(hit.id, record) ?? hit;
      } catch { partial = true; return hit; }
    }));
    return partial ? { hits: enriched, partial: true } : { hits: enriched };
  } catch {
    return { hits: [], down: true };
  }
}
