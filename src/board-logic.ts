// The leaderboards: handles, links, board scores and the four boards, as plain SQL over an injected `exec` (as inbox-logic.ts),
// so `node --test` drives it with node:sqlite. The Board Durable Object (src/board.ts) is a thin shell around it.
// Only devices that joined are ever stored here. A board score is a finished run of today's daily, with the giveaway answers at 0.
import type { Exec } from "./inbox-logic";
import { runBadges } from "../public/badges.js";
import { scoreOf } from "../public/box-logic.js";

export type { Exec };
export const BOARD_TOP = 20;
export const MAX_PROFILES = 20000; // made-up device ids are free, so this bounds the storage (the Turnstile pass on join is the real fence)
export const KINDS = ["today", "week", "streak", "all", "box"] as const;
export type Kind = (typeof KINDS)[number];

export const SCHEMA = `
  CREATE TABLE IF NOT EXISTS profiles(device TEXT PRIMARY KEY, handle TEXT, handle_lc TEXT UNIQUE, link TEXT, joined_day TEXT, changed_day TEXT);
  CREATE TABLE IF NOT EXISTS runs(device TEXT, day TEXT, score INTEGER, at INTEGER, real INTEGER, deep INTEGER, misses INTEGER, PRIMARY KEY(device, day));
  CREATE INDEX IF NOT EXISTS runs_day ON runs(day, score DESC, at, device);
  CREATE TABLE IF NOT EXISTS weeks(week TEXT, device TEXT, sum INTEGER, last_at INTEGER, PRIMARY KEY(week, device));
  CREATE INDEX IF NOT EXISTS weeks_rank ON weeks(week, sum DESC, last_at, device);
  CREATE TABLE IF NOT EXISTS totals(device TEXT PRIMARY KEY, sum INTEGER, last_at INTEGER, days INTEGER);
  CREATE INDEX IF NOT EXISTS totals_rank ON totals(sum DESC, last_at, device);
  CREATE TABLE IF NOT EXISTS streaks(device TEXT PRIMARY KEY, last_day TEXT, len INTEGER, at INTEGER);
  CREATE INDEX IF NOT EXISTS streaks_rank ON streaks(last_day, len DESC, at, device);
  CREATE TABLE IF NOT EXISTS cool(device TEXT PRIMARY KEY, day TEXT);
  CREATE TABLE IF NOT EXISTS badges(device TEXT, id TEXT, level INTEGER, at INTEGER, PRIMARY KEY(device, id));
  CREATE TABLE IF NOT EXISTS boxruns(week INTEGER, device TEXT, trial INTEGER, start INTEGER, score INTEGER, solved INTEGER, elapsed INTEGER, PRIMARY KEY(week, device));
  CREATE INDEX IF NOT EXISTS boxruns_rank ON boxruns(week, score DESC, elapsed, device);
  CREATE TABLE IF NOT EXISTS boxobj(week INTEGER, device TEXT, objective TEXT, at INTEGER, hints INTEGER, PRIMARY KEY(week, device, objective));
  CREATE TABLE IF NOT EXISTS boxhints(week INTEGER, device TEXT, objective TEXT, k INTEGER, PRIMARY KEY(week, device, objective));
  CREATE TABLE IF NOT EXISTS boxpass(week INTEGER, device TEXT, PRIMARY KEY(week, device));
`;

// ---------- handles ----------

const HANDLE_RE = /^[A-Za-z0-9_.-]{3,20}$/;
// A small list, on purpose: long words match anywhere in the handle (after digits are read as letters and separators dropped),
// short ones only as the whole handle or a whole word, so "spicy" and "raccoon" stay free.
const BLOCK_SUB = ["nigger", "nigga", "faggot", "tranny", "retard", "chink", "hitler", "admin", "zerodaily", "official", "support", "moderator"];
const BLOCK_WORD = ["kike", "spic", "fag", "coon", "paki", "mod", "mods", "staff"];
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b" };

/** True for a handle that is a slur or poses as the owner or a moderator. */
export function blocked(handle: string): boolean {
  const spaced = handle.toLowerCase().replace(/[0134578]/g, (c) => LEET[c]);
  const flat = spaced.replace(/[^a-z]/g, "");
  return BLOCK_SUB.some((w) => flat.includes(w)) || BLOCK_WORD.includes(flat) || spaced.split(/[^a-z]+/).some((t) => BLOCK_WORD.includes(t));
}

/** A handle as typed: 3-20 of letters, digits, _ . - and not blocked. */
export function cleanBoardHandle(raw: unknown): { ok: true; handle: string } | { ok: false; error: string } {
  const h = typeof raw === "string" ? raw.trim() : "";
  if (!HANDLE_RE.test(h)) return { ok: false, error: "handle: 3-20 characters, letters, digits, _ . -" };
  if (blocked(h)) return { ok: false, error: "that handle is not allowed" };
  return { ok: true, handle: h };
}

// ---------- links ----------

/** Host (without a leading www.) to the short label it shows as. */
export const LINK_HOSTS: Record<string, string> = {
  "github.com": "github", "linkedin.com": "linkedin", "x.com": "x", "twitter.com": "twitter", "gitlab.com": "gitlab",
  "codeberg.org": "codeberg", "tryhackme.com": "tryhackme", "hackthebox.com": "hackthebox", "app.hackthebox.com": "hackthebox", "bsky.app": "bsky",
};
export const LINK_MAX = 200;

/** An optional link: https only, host exactly on the list (www. optional), no login part, no port, at most 200 characters.
 *  Stored normalised: https, host without www., path and query, no fragment, no trailing slash. Empty means no link (null). */
export function cleanLink(raw: unknown): { ok: true; link: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || (typeof raw === "string" && !raw.trim())) return { ok: true, link: null };
  const bad = { ok: false as const, error: "link: https only, from github, linkedin, x, twitter, gitlab, codeberg, tryhackme, hackthebox or bsky" };
  if (typeof raw !== "string") return bad;
  const s = raw.trim();
  if (s.length > LINK_MAX || /[\s\p{Cc}\p{Cf}]/u.test(s)) return bad;
  let u: URL;
  try { u = new URL(s); } catch { return bad; }
  const host = u.hostname.replace(/^www\./, "");
  if (u.protocol !== "https:" || u.username || u.password || u.port || !Object.hasOwn(LINK_HOSTS, host)) return bad;
  const link = `https://${host}${u.pathname.replace(/\/+$/, "")}${u.search}`;
  return link.length > LINK_MAX ? bad : { ok: true, link };
}

/** What a stored link shows as ("github"), or null for a link that is not on the list. */
export function linkLabel(link: string | null): string | null {
  if (!link) return null;
  try { return LINK_HOSTS[new URL(link).hostname] ?? null; } catch { return null; }
}

// ---------- scoring and weeks ----------

/** A board score: the points of a finished run, with each prompt's "you could have said" answers (the same three for everyone,
 *  and a second browser can read them by timing out) worth 0. `rows` is one {answer, points} per prompt, `giveaway` the names per prompt. */
export function boardScore(rows: { answer: string | null; points: number }[], giveaway: string[][]): number {
  return rows.reduce((sum, r, i) => sum + (r.answer !== null && giveaway[i]?.includes(r.answer) ? 0 : r.points), 0);
}

const DAY_MS = 864e5;
/** The Monday (UTC) of the ISO week a "YYYY-MM-DD" day is in: the same weeks as Exploitle. */
export function weekStart(day: string): string {
  const d = Math.floor(Date.parse(day) / DAY_MS);
  return new Date((d - ((d + 3) % 7)) * DAY_MS).toISOString().slice(0, 10); // day 0 (1970-01-01) was a Thursday
}
export const dayBefore = (day: string): string => new Date(Date.parse(day) - DAY_MS).toISOString().slice(0, 10);

// ---------- profiles ----------

export type JoinResult = "ok" | "taken" | "limit" | "cooldown" | "full";

/** Creates a profile, or changes the handle or link of an existing one. A change is allowed once per UTC day; a device that left
 *  today cannot join again until tomorrow, so leaving is not a way round that. "taken" is a handle in use by another device, in any case. */
export function join(exec: Exec, device: string, handle: string, link: string | null, today: string): JoinResult {
  const lc = handle.toLowerCase();
  const other = exec("SELECT device FROM profiles WHERE handle_lc=?", lc)[0];
  if (other && other.device !== device) return "taken";
  const me = exec("SELECT handle, link, changed_day FROM profiles WHERE device=?", device)[0];
  if (me) {
    if (me.handle === handle && me.link === link) return "ok";
    if (me.changed_day === today) return "limit";
    exec("UPDATE profiles SET handle=?, handle_lc=?, link=?, changed_day=? WHERE device=?", handle, lc, link, today, device);
    return "ok";
  }
  exec("DELETE FROM cool WHERE day<?", today);
  if (exec("SELECT 1 FROM cool WHERE device=? AND day=?", device, today).length) return "cooldown";
  if ((exec("SELECT COUNT(*) AS n FROM profiles")[0].n as number) >= MAX_PROFILES) return "full";
  exec("INSERT INTO profiles VALUES (?,?,?,?,?,NULL)", device, handle, lc, link, today);
  return "ok";
}

/** Deletes a profile and every row of it. True when there was one. `cool` marks a player's own leaving (the owner's removal sets none). */
export function remove(exec: Exec, device: string, today: string, cool: boolean): boolean {
  const had = exec("SELECT 1 FROM profiles WHERE device=?", device).length > 0;
  for (const t of ["profiles", "runs", "weeks", "totals", "streaks", "badges", "boxruns", "boxobj", "boxhints", "boxpass"]) exec(`DELETE FROM ${t} WHERE device=?`, device);
  if (had && cool) exec("INSERT OR REPLACE INTO cool VALUES (?,?)", device, today);
  return had;
}

export const profileOf = (exec: Exec, device: string) => {
  const r = exec("SELECT handle, link, joined_day, changed_day FROM profiles WHERE device=?", device)[0];
  return r && { handle: r.handle as string, link: r.link as string | null, joined: r.joined_day as string, changedDay: r.changed_day as string | null };
};

export const deviceOf = (exec: Exec, handle: string): string | null => (exec("SELECT device FROM profiles WHERE handle_lc=?", handle.toLowerCase())[0]?.device as string | undefined) ?? null;

/** The owner's list: every profile with its all-time sum. */
export function listProfiles(exec: Exec) {
  return exec("SELECT p.handle, p.link, p.joined_day, COALESCE(t.sum,0) AS total, COALESCE(t.days,0) AS days FROM profiles p LEFT JOIN totals t ON t.device=p.device ORDER BY p.joined_day, p.handle_lc")
    .map((r) => ({ handle: r.handle as string, link: r.link as string | null, joined: r.joined_day as string, total: r.total as number, days: r.days as number }));
}

// ---------- recording a run ----------

/** Files a finished run of `day` for a device that joined. False when there is no profile, or the day is already filed.
 *  Weekly and all-time sums and the streak are kept up to date here, so a board read is one index range. */
export type RunStats = { real: number; deep: number; misses: number };
export function record(exec: Exec, device: string, day: string, score: number, at: number, stats?: RunStats): boolean {
  if (!exec("SELECT 1 FROM profiles WHERE device=?", device).length) return false;
  if (exec("INSERT OR IGNORE INTO runs VALUES (?,?,?,?,?,?,?) RETURNING 1", device, day, score, at, stats?.real ?? null, stats?.deep ?? null, stats?.misses ?? null).length === 0) return false;
  exec("INSERT INTO weeks VALUES (?,?,?,?) ON CONFLICT(week, device) DO UPDATE SET sum=sum+excluded.sum, last_at=MAX(last_at, excluded.last_at)", weekStart(day), device, score, at);
  exec("INSERT INTO totals VALUES (?,?,?,1) ON CONFLICT(device) DO UPDATE SET sum=sum+excluded.sum, last_at=MAX(last_at, excluded.last_at), days=days+1", device, score, at);
  const s = exec("SELECT last_day, len FROM streaks WHERE device=?", device)[0];
  const len = s && s.last_day === dayBefore(day) ? (s.len as number) + 1 : 1;
  exec("INSERT OR REPLACE INTO streaks VALUES (?,?,?,?)", device, day, len, at);
  // Badges come only from recorded data: a run filed without its stats (null) earns none of the run badges.
  if (stats) for (const b of runBadges({ ...stats, streak: len })) award(exec, device, b.id, b.level, at);
  return true;
}

// ---------- reading the boards ----------

export type Entry = { rank: number; handle: string; link: string | null; value: number; at: number; device?: string };

// Per board: where the rows come from, the group a read uses (an index range) and what orders them. All four sort by value, then
// earlier finish, then device (so a rank is always unique).
type DailyKind = Exclude<Kind, "box">;
const SPEC = {
  today: { from: "runs", where: "day=?", val: "score", at: "at" },
  week: { from: "weeks", where: "week=?", val: "sum", at: "last_at" },
  all: { from: "totals", where: "1=1", val: "sum", at: "last_at" },
  streak: { from: "streaks", where: "last_day=?", val: "len", at: "at" },
} as const;

/** The groups a board reads: one for today, week and all time; today and yesterday for the streak (a run that ended yesterday is alive). */
function groups(kind: DailyKind, day: string): (string | null)[] {
  return kind === "today" ? [day] : kind === "week" ? [weekStart(day)] : kind === "all" ? [null] : [day, dayBefore(day)];
}

/** The top rows of a board, best first. */
export function top(exec: Exec, kind: DailyKind, day: string, limit = BOARD_TOP): Entry[] {
  const s = SPEC[kind];
  const rows = groups(kind, day).flatMap((g) =>
    exec(`SELECT p.handle, p.link, b.${s.val} AS v, b.${s.at} AS at, b.device FROM ${s.from} b JOIN profiles p ON p.device=b.device WHERE ${s.where} ORDER BY b.${s.val} DESC, b.${s.at}, b.device LIMIT ?`, ...(g === null ? [] : [g]), limit));
  rows.sort((a, b) => (b.v as number) - (a.v as number) || (a.at as number) - (b.at as number) || ((a.device as string) < (b.device as string) ? -1 : 1));
  return rows.slice(0, limit).map((r, i) => ({ rank: i + 1, handle: r.handle as string, link: r.link as string | null, value: r.v as number, at: r.at as number, device: r.device as string }));
}

/** One device's place on a board, or null when it has no row there (a streak that died counts as none). */
export function placeOf(exec: Exec, kind: DailyKind, day: string, device: string): { rank: number; value: number } | null {
  const s = SPEC[kind];
  let mine: Record<string, unknown> | undefined;
  for (const g of groups(kind, day)) {
    mine = exec(`SELECT ${s.val} AS v, ${s.at} AS at FROM ${s.from} WHERE ${s.where} AND device=?`, ...(g === null ? [] : [g]), device)[0];
    if (mine) break;
  }
  if (!mine) return null;
  let ahead = 0;
  for (const g of groups(kind, day)) {
    ahead += exec(`SELECT COUNT(*) AS n FROM ${s.from} WHERE ${s.where} AND (${s.val} > ? OR (${s.val} = ? AND (${s.at} < ? OR (${s.at} = ? AND device < ?))))`, ...(g === null ? [] : [g]), mine.v as number, mine.v as number, mine.at as number, mine.at as number, device)[0].n as number;
  }
  return { rank: ahead + 1, value: mine.v as number };
}

// ---------- badges ----------

/** Gives a badge, or raises its level. Never lowers one: a badge is kept until the profile leaves. */
export function award(exec: Exec, device: string, id: string, level: number, at: number): void {
  exec("INSERT INTO badges VALUES (?,?,?,?) ON CONFLICT(device, id) DO UPDATE SET level=MAX(level, excluded.level)", device, id, level, at);
}

export type Badge = { id: string; level: number };

/** The badges of each device, by device. */
export function badgesFor(exec: Exec, devices: string[]): Map<string, Badge[]> {
  const out = new Map<string, Badge[]>();
  if (!devices.length) return out;
  for (const r of exec(`SELECT device, id, level FROM badges WHERE device IN (${devices.map(() => "?").join(",")}) ORDER BY at, id`, ...devices)) {
    const list = out.get(r.device as string) ?? [];
    list.push({ id: r.id as string, level: r.level as number });
    out.set(r.device as string, list);
  }
  return out;
}

// ---------- the Exploitle board: this week's trial, scored on the server ----------

export type Objective = { id: string; points: number };
export type BoxScore = { total: number; solved: number; minutes: number; bonus: number; elapsed: number; done: boolean };

/** The first action of the week's trial for a device (first start wins). Nothing is stored for a device without a profile. */
export function boxStart(exec: Exec, device: string, week: number, trial: number, now: number): boolean {
  if (!exec("SELECT 1 FROM profiles WHERE device=?", device).length) return false;
  exec("INSERT OR IGNORE INTO boxruns VALUES (?,?,?,?,0,0,0)", week, device, trial, now);
  return true;
}

/** A hint reveal: hint `k` of an objective means k hints used (the highest asked counts, each only once). Nothing once the objective is solved. */
export function boxHint(exec: Exec, device: string, week: number, trial: number, objective: string, k: number, now: number): void {
  if (!boxStart(exec, device, week, trial, now)) return;
  if (exec("SELECT 1 FROM boxobj WHERE week=? AND device=? AND objective=?", week, device, objective).length) return;
  exec("INSERT INTO boxhints VALUES (?,?,?,?) ON CONFLICT(week, device, objective) DO UPDATE SET k=MAX(k, excluded.k)", week, device, objective, k);
}

/** Records objectives the Worker has just checked as solved (first solve wins, with the hints used by then) and returns the device's
 *  score for the week, by the page's own formula (scoreOf in public/box-logic.js) on server times: the clock runs from the first
 *  action to the last solve. Null for a device without a profile. */
export function boxSolve(exec: Exec, device: string, week: number, trial: number, objectives: Objective[], ids: string[], now: number): BoxScore | null {
  if (!boxStart(exec, device, week, trial, now)) return null;
  for (const id of ids) {
    if (!objectives.some((o) => o.id === id)) continue;
    const k = (exec("SELECT k FROM boxhints WHERE week=? AND device=? AND objective=?", week, device, id)[0]?.k as number | undefined) ?? 0;
    exec("INSERT OR IGNORE INTO boxobj VALUES (?,?,?,?,?)", week, device, id, now, k);
  }
  const rows = exec("SELECT objective, at, hints FROM boxobj WHERE week=? AND device=?", week, device);
  const solved: Record<string, number> = {};
  let last = 0;
  for (const r of rows) { solved[r.objective as string] = r.hints as number; last = Math.max(last, r.at as number); }
  const start = exec("SELECT start FROM boxruns WHERE week=? AND device=?", week, device)[0].start as number;
  const elapsed = rows.length ? Math.max(0, last - start) : 0;
  const r = scoreOf(objectives, solved, elapsed) as { total: number; solved: number; minutes: number; bonus: number };
  exec("UPDATE boxruns SET score=?, solved=?, elapsed=? WHERE week=? AND device=?", r.total, r.solved, elapsed, week, device);
  const done = r.solved === objectives.length;
  if (done) award(exec, device, "box", 1, now);
  return { ...r, elapsed, done };
}

/** The device holds a Turnstile pass: its box score may enter the board. */
export function boxPass(exec: Exec, device: string, week: number): void {
  if (exec("SELECT 1 FROM boxruns WHERE week=? AND device=?", week, device).length) exec("INSERT OR IGNORE INTO boxpass VALUES (?,?)", week, device);
}

export type BoxEntry = Entry & { device: string; solved: number; minutes: number };
const BOX_FROM = "boxruns b JOIN profiles p ON p.device=b.device JOIN boxpass x ON x.week=b.week AND x.device=b.device";

/** The top of the week's box board: score, then the shorter solve time. Only devices with a pass and at least one solve. */
export function topBox(exec: Exec, week: number, limit = BOARD_TOP): BoxEntry[] {
  return exec(`SELECT p.handle, p.link, b.score AS v, b.elapsed AS at, b.solved, b.device FROM ${BOX_FROM} WHERE b.week=? AND b.solved>0 ORDER BY b.score DESC, b.elapsed, b.device LIMIT ?`, week, limit)
    .map((r, i) => ({ rank: i + 1, handle: r.handle as string, link: r.link as string | null, value: r.v as number, at: r.at as number, device: r.device as string, solved: r.solved as number, minutes: Math.floor((r.at as number) / 60000) }));
}

/** A device's place on the box board. `pending`: it has a score but no pass yet, so it is not listed. */
export function placeOfBox(exec: Exec, week: number, device: string): { rank?: number; value: number; solved: number; minutes: number; pending?: boolean } | null {
  const mine = exec("SELECT score, elapsed, solved FROM boxruns WHERE week=? AND device=? AND solved>0", week, device)[0];
  if (!mine) return null;
  const minutes = Math.floor((mine.elapsed as number) / 60000);
  if (!exec("SELECT 1 FROM boxpass WHERE week=? AND device=?", week, device).length) return { value: mine.score as number, solved: mine.solved as number, minutes, pending: true };
  const ahead = exec(`SELECT COUNT(*) AS n FROM ${BOX_FROM} WHERE b.week=? AND b.solved>0 AND (b.score > ? OR (b.score = ? AND (b.elapsed < ? OR (b.elapsed = ? AND b.device < ?))))`, week, mine.score as number, mine.score as number, mine.elapsed as number, mine.elapsed as number, device)[0].n as number;
  return { rank: ahead + 1, value: mine.score as number, solved: mine.solved as number, minutes };
}
