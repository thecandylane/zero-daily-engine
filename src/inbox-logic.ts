// The owner's inbox: rejected answers (the miss log), 0-day claims and prompt ideas. Plain SQL over an injected `exec`, so `node --test`
// drives it with node:sqlite. The Inbox Durable Object (src/inbox.ts) is a thin shell around it.
import { normalise } from "./logic.ts";
import { cleanNick } from "./room-logic.ts";

export type Exec = (query: string, ...args: (string | number | null)[]) => Record<string, unknown>[];

export const TEXT_MAX = 60;
export const MISS_PER_PROMPT = 3; // per device per day
// Across everyone, per day: made-up device ids are free, so these caps are what bounds the storage.
export const DAY_CAPS = { miss: 20000, claim: 2000, idea: 1000 };
export const IDEA_MAX = 100;
export const EXAMPLE_MAX = 40;
export const EXAMPLES = 3;
export const IDEAS_PER_DEVICE = 3; // per UTC day
export const LIST_MAX = 100; // rows per prompt in the owner's list
// Per address per UTC day, so made-up device ids cannot fill a day's caps from one place.
export const IP_CAPS = { miss: 60, claim: 10, idea: 5 };

export const SCHEMA = `
  CREATE TABLE IF NOT EXISTS miss(day TEXT, prompt TEXT, text TEXT, n INTEGER, first INTEGER, PRIMARY KEY(day, prompt, text));
  CREATE TABLE IF NOT EXISTS miss_dev(day TEXT, prompt TEXT, device TEXT, text TEXT, PRIMARY KEY(day, prompt, device, text));
  CREATE TABLE IF NOT EXISTS claims(day TEXT, prompt TEXT, device TEXT, text TEXT, handle TEXT, at INTEGER, PRIMARY KEY(day, prompt, device));
  CREATE TABLE IF NOT EXISTS cap(day TEXT, kind TEXT, n INTEGER, PRIMARY KEY(day, kind));
  CREATE TABLE IF NOT EXISTS ideas(id INTEGER PRIMARY KEY, day TEXT, device TEXT, idea TEXT, examples TEXT, handle TEXT, at INTEGER);
  CREATE INDEX IF NOT EXISTS ideas_device ON ideas(day, device);
  CREATE TABLE IF NOT EXISTS salt(k INTEGER PRIMARY KEY, v TEXT);
  CREATE TABLE IF NOT EXISTS miss_past(day TEXT, prompt TEXT, text TEXT, ips INTEGER, PRIMARY KEY(day, prompt, text));
  CREATE TABLE IF NOT EXISTS ip_cap(day TEXT, kind TEXT, ip TEXT, n INTEGER, PRIMARY KEY(day, kind, ip));
  CREATE TABLE IF NOT EXISTS miss_ip(day TEXT, prompt TEXT, text TEXT, ip TEXT, PRIMARY KEY(day, prompt, text, ip));
`;

/** At most `max` characters (whole code points). */
const cut = (s: string, max: number): string => Array.from(s).slice(0, max).join("");

/** Typed text made safe to store and print: control and invisible formatting characters become spaces, runs collapse, then it is capped. */
export function cleanText(raw: unknown, max: number): string {
  return typeof raw === "string" ? cut(raw.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim(), max).trim() : "";
}

/** An optional handle, by the LAN nickname rules: null when left empty, undefined when it is not allowed. */
export function cleanHandle(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return null;
  return cleanNick(raw, []) ?? undefined;
}

/** What one address counts as: an IPv4 address, or an IPv6 /48 (one customer can hold that many). */
export function ipGroup(ip: string): string {
  if (!ip.includes(":") || ip.includes(".")) return ip; // IPv4, IPv4-mapped IPv6 or nothing
  const [head, tail] = ip.toLowerCase().split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const all = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return all.slice(0, 3).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}

const dayNumber = (day: string) => Date.parse(day) / 864e5;

/** The stored stand-in for an address: a hash salted per instance and day. Whoever reads the storage while the salt is there can
 *  reverse it by trying addresses; purge() deletes the salt and the hashes once the day is over. */
export async function ipKey(exec: Exec, day: string, ip: string): Promise<string> {
  exec("INSERT OR IGNORE INTO salt VALUES (?,?)", dayNumber(day), crypto.randomUUID());
  const salt = exec("SELECT v FROM salt WHERE k=?", dayNumber(day))[0].v as string;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${salt}|${day}|${ipGroup(ip)}`));
  return Array.from(new Uint8Array(hash, 0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Deletes the salts, address caps and miss addresses of days before `today`, keeping only how many addresses sent each miss.
 *  True while any salt or address row is left. */
export function purge(exec: Exec, today: string): boolean {
  exec(`INSERT INTO miss_past SELECT day, prompt, text, COUNT(*) FROM miss_ip WHERE day<? GROUP BY day, prompt, text
      ON CONFLICT(day, prompt, text) DO UPDATE SET ips=ips+excluded.ips`, today);
  exec("DELETE FROM miss_ip WHERE day<?", today);
  exec("DELETE FROM ip_cap WHERE day<?", today);
  exec("DELETE FROM salt WHERE k<?", dayNumber(today));
  return exec("SELECT 1 FROM salt UNION ALL SELECT 1 FROM ip_cap UNION ALL SELECT 1 FROM miss_ip LIMIT 1").length > 0;
}

/** Counts one write against the address's cap and the day's cap for its kind; says which one is already reached.
 *  The address is checked first, so a capped one never uses up the day's room. */
function take(exec: Exec, day: string, kind: keyof typeof DAY_CAPS, ip: string): "ok" | "ipcap" | "cap" {
  const mine = (exec("SELECT n FROM ip_cap WHERE day=? AND kind=? AND ip=?", day, kind, ip)[0]?.n as number) ?? 0;
  if (mine >= IP_CAPS[kind]) return "ipcap";
  const n = (exec("SELECT n FROM cap WHERE day=? AND kind=?", day, kind)[0]?.n as number) ?? 0;
  if (n >= DAY_CAPS[kind]) return "cap";
  exec("INSERT INTO cap VALUES (?,?,1) ON CONFLICT(day, kind) DO UPDATE SET n=n+1", day, kind);
  exec("INSERT INTO ip_cap VALUES (?,?,?,1) ON CONFLICT(day, kind, ip) DO UPDATE SET n=n+1", day, kind, ip);
  return "ok";
}

/** Logs one rejected answer. A device counts once per text, and at most MISS_PER_PROMPT texts per prompt per day. True when counted. */
export function recordMiss(exec: Exec, m: { day: string; prompt: string; device: string; guess: string; ip: string }, now: number): boolean {
  const text = cut(normalise(m.guess), TEXT_MAX);
  if (!text) return false;
  const mine = exec("SELECT text FROM miss_dev WHERE day=? AND prompt=? AND device=?", m.day, m.prompt, m.device);
  if (mine.length >= MISS_PER_PROMPT || mine.some((r) => r.text === text) || take(exec, m.day, "miss", m.ip) !== "ok") return false;
  exec("INSERT INTO miss_dev VALUES (?,?,?,?)", m.day, m.prompt, m.device, text);
  exec("INSERT OR IGNORE INTO miss_ip VALUES (?,?,?,?)", m.day, m.prompt, text, m.ip);
  exec("INSERT INTO miss VALUES (?,?,?,1,?) ON CONFLICT(day, prompt, text) DO UPDATE SET n=n+1", m.day, m.prompt, text, now);
  return true;
}

export type Claim = { day: string; prompt: string; device: string; text: string; handle: string | null; ip: string };

/** One claim per prompt per device per day. */
export function addClaim(exec: Exec, c: Claim, now: number): "ok" | "dup" | "ipcap" | "cap" {
  if (exec("SELECT 1 FROM claims WHERE day=? AND prompt=? AND device=?", c.day, c.prompt, c.device).length) return "dup";
  const room = take(exec, c.day, "claim", c.ip);
  if (room !== "ok") return room;
  exec("INSERT INTO claims VALUES (?,?,?,?,?,?)", c.day, c.prompt, c.device, c.text, c.handle, now);
  return "ok";
}

const iso = (ms: unknown) => new Date(ms as number).toISOString();

/** The owner's view of one prompt on one day: the misses sent from the most addresses first, and the claims oldest first (the first finder leads). */
export function promptReport(exec: Exec, day: string, prompt: string) {
  return {
    misses: exec(`SELECT m.text, m.n, m.first, COALESCE(p.ips, 0) + COUNT(i.ip) AS ips FROM miss m
        LEFT JOIN miss_ip i ON i.day=m.day AND i.prompt=m.prompt AND i.text=m.text
        LEFT JOIN miss_past p ON p.day=m.day AND p.prompt=m.prompt AND p.text=m.text
        WHERE m.day=? AND m.prompt=? GROUP BY m.text ORDER BY ips DESC, m.n DESC, m.first, m.text LIMIT ?`, day, prompt, LIST_MAX)
      .map((r) => ({ text: r.text as string, ips: r.ips as number, count: r.n as number, first: iso(r.first) })),
    claims: exec("SELECT text, handle, at FROM claims WHERE day=? AND prompt=? ORDER BY at LIMIT ?", day, prompt, LIST_MAX)
      .map((r) => ({ text: r.text as string, handle: r.handle as string | null, at: iso(r.at) })),
  };
}

export type Idea = { idea: string; examples: string[]; handle: string | null };

/** A prompt-idea form body, cleaned; or the reason it is refused. Over-long fields are refused, not cut. */
export function parseIdea(b: Record<string, unknown>): Idea | string {
  const fits = (raw: unknown, max: number) => typeof raw === "string" && raw.length <= 4 * max && Array.from(cleanText(raw, 4 * max)).length <= max;
  const idea = cleanText(b.idea, IDEA_MAX);
  if (!fits(b.idea, IDEA_MAX) || idea.length < 3) return `prompt idea: 3 to ${IDEA_MAX} characters`;
  const raw = b.examples ?? [];
  if (!Array.isArray(raw) || raw.length > EXAMPLES || !raw.every((x) => fits(x, EXAMPLE_MAX))) return `examples: at most ${EXAMPLES}, ${EXAMPLE_MAX} characters each`;
  const handle = cleanHandle(b.handle);
  if (handle === undefined) return "handle: 1-16 letters, digits, space, _ or -";
  return { idea, examples: raw.map((x) => cleanText(x, EXAMPLE_MAX)).filter(Boolean), handle };
}

/** Stores one idea: at most IDEAS_PER_DEVICE per device per UTC day. */
export function addIdea(exec: Exec, i: Idea & { day: string; device: string; ip: string }, now: number): "ok" | "limit" | "cap" {
  if ((exec("SELECT COUNT(*) AS n FROM ideas WHERE day=? AND device=?", i.day, i.device)[0].n as number) >= IDEAS_PER_DEVICE) return "limit";
  const room = take(exec, i.day, "idea", i.ip);
  if (room !== "ok") return room === "ipcap" ? "limit" : "cap";
  exec("INSERT INTO ideas VALUES (NULL,?,?,?,?,?,?)", i.day, i.device, i.idea, JSON.stringify(i.examples), i.handle, now);
  return "ok";
}

/** The owner's view: 200 ideas older than `before` (an id), newest first. */
export function listIdeas(exec: Exec, before: number) {
  return exec("SELECT id, day, idea, examples, handle, at FROM ideas WHERE id<? ORDER BY id DESC LIMIT 200", before)
    .map((r) => ({ id: r.id as number, day: r.day as string, at: iso(r.at), idea: r.idea as string, examples: JSON.parse(r.examples as string) as string[], handle: r.handle as string | null }));
}
