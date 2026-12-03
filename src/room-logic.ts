// LAN party room state machine: pure, no Worker APIs, so `node --test` drives it directly. The Room Durable Object (src/room.ts) is a thin shell around it.
import { grade, matchAnswer } from "./logic.ts";
import type { Day } from "./logic.ts";
import { panicAnswer, panicDropped, panicLeft, panicTick, startRound } from "./panic-logic.ts";
import type { Round } from "./panic-logic.ts";

export const ROOM_MAX = 60;
export const PROMPT_MS = 25000;
export const IDLE_MS = 2 * 3600e3;
export const ONLY_YOU = 10;
export const ONLY_YOU_MIN = 3; // the bonus needs a room of 3+ players

// ---------- codes ----------
const LETTERS = "BCDFGHJKLMNPQRSTVWXYZ"; // 21 letters, no vowels, so a code never spells a word
export const ROOM_RE = /^[BCDFGHJKLMNPQRSTVWXYZ]{4}$/;
export function newRoomCode(): string {
  let s = "";
  while (s.length < 4) for (const b of crypto.getRandomValues(new Uint8Array(8))) if (b < 231 && s.length < 4) s += LETTERS[b % 21]; // 231 = 21 * 11: no modulo bias
  return s;
}

// ---------- nicknames ----------
/** 1-16 chars of letters, digits, space, _ and -, trimmed. A taken name (any case) gets a digit appended (Sam, Sam2, Sam3...). Null when invalid or no free name. */
export function cleanNick(raw: unknown, taken: string[]): string | null {
  const nick = typeof raw === "string" ? raw.trim() : "";
  if (!/^[A-Za-z0-9 _-]{1,16}$/.test(nick)) return null;
  const used = new Set(taken.map((t) => t.toLowerCase()));
  if (!used.has(nick.toLowerCase())) return nick;
  for (let i = 2; i < 100; i++) {
    const c = nick.slice(0, 16 - String(i).length) + i;
    if (!used.has(c.toLowerCase())) return c;
  }
  return null;
}

// ---------- state ----------
export type Player = { id: string; device: string; nick: string; score: number; deep: number; n: number; connected: boolean; panics?: number };
export type Mode = "classic" | "panic";
export type Row = { id: string; nick: string; guess: string | null; name: string | null; tier: number; ring: string; points: number; only: boolean; honeypot?: true; credit?: string };
export type RoomState = {
  host: string;
  phase: "lobby" | "prompt" | "reveal" | "done";
  mode?: Mode; // the host picks it at the start; a room saved before panic mode has none, which is classic
  round?: Round; // panic mode's current round (holds the secret fuse)
  day: string;
  number: number;
  idx: number;
  deadline: number; // when the classic prompt, or panic mode's reveal, ends
  last: number; // last human activity, ms (the 2 h cleanup counts from it)
  joined: number; // next join order
  players: Player[];
  banned: string[]; // kicked devices
  guesses: Record<string, string>; // player id -> latest guess for the current prompt
  rows: Row[]; // the last reveal
};

export const newRoom = (host: string, now: number): RoomState =>
  ({ host, phase: "lobby", day: "", number: 0, idx: 0, deadline: 0, last: now, joined: 0, players: [], banned: [], guesses: {}, rows: [] });

/** A player joins, or a known device rejoins and keeps its id, nick and score. Returns the player, or an error string. */
export function join(s: RoomState, device: string, nick: unknown): Player | string {
  const old = s.players.find((p) => p.device === device);
  if (old) return old;
  if (s.banned.includes(device)) return "you were removed from this room";
  if (s.phase !== "lobby") return "the game has started";
  if (s.players.length >= ROOM_MAX) return "room is full";
  const clean = cleanNick(nick, s.players.map((p) => p.nick));
  if (!clean) return "nickname: 1-16 letters, digits, space, _ or -";
  const p: Player = { id: "p" + s.joined, device, nick: clean, score: 0, deep: -1, n: s.joined++, connected: true, panics: 0 };
  s.players.push(p);
  return p;
}

/** Finished days a room may play: before today, and not the day /api/today falls back to (same rule as `over` in index.ts). */
export function finishedDays(keys: string[], today: string): string[] {
  const k = [...keys].sort();
  const playing = k.filter((x) => x <= today).pop() ?? k[0];
  return k.filter((x) => x < today && x !== playing);
}

/** Score order: points, then deepest hit (classic) or fewer kernel panics (panic), then join order. */
export const standings = (players: Player[], mode: Mode = "classic"): Player[] =>
  [...players].sort((a, b) => b.score - a.score || (mode === "panic" ? (a.panics ?? 0) - (b.panics ?? 0) : b.deep - a.deep) || a.n - b.n);

/** One prompt's rows: each player's matched answer, curated tier, points, and the only-you bonus (a hit nobody else in a 3+ room matched).
 *  A honeypot scores its flat points and never gets the bonus. Misses are 0. */
export function scoreRows(prompt: Day["prompts"][number], players: Player[], guesses: Record<string, string>): Row[] {
  const hits = players.map((p) => ({ p, a: guesses[p.id] ? matchAnswer(guesses[p.id], prompt.answers) : null }));
  const seen = new Map<string, number>();
  for (const h of hits) if (h.a) seen.set(h.a.name, (seen.get(h.a.name) ?? 0) + 1);
  return hits
    .map(({ p, a }) => {
      const only = !!a && !a.honeypot && seen.get(a.name) === 1 && players.length >= ONLY_YOU_MIN;
      const g = a ? grade(a, a.tier) : { tier: -1, ringLabel: "miss", points: 0 };
      return { id: p.id, nick: p.nick, guess: guesses[p.id] ?? null, name: a?.name ?? null, tier: g.tier, ring: g.ringLabel, points: g.points + (only ? ONLY_YOU : 0), only, ...(g.honeypot && { honeypot: true as const }), ...(a?.credit && { credit: a.credit }) };
    })
    .sort((x, y) => y.points - x.points || x.nick.localeCompare(y.nick));
}

/** Ends the current prompt: scores it and moves to reveal. */
function endPrompt(s: RoomState, day: Day): void {
  s.rows = scoreRows(day.prompts[s.idx], s.players, s.guesses);
  for (const r of s.rows) {
    const p = s.players.find((x) => x.id === r.id)!;
    p.score += r.points;
    if (!r.honeypot) p.deep = Math.max(p.deep, r.tier); // a honeypot reaches no ring
  }
  s.guesses = {};
  s.phase = "reveal";
}

/** When the server must act next on its own (Infinity: never). */
export function wakeAt(s: RoomState): number {
  if (s.mode === "panic") return s.phase === "prompt" ? Math.min(s.round!.fuse, s.round!.drop ?? Infinity) : s.phase === "reveal" ? s.deadline : Infinity;
  return s.phase === "prompt" ? s.deadline : Infinity;
}

/** A player's last socket closed. */
export function leave(s: RoomState, p: Player, now: number): void {
  p.connected = false;
  if (s.mode === "panic") panicDropped(s, p.id, now);
}

/** The alarm's job: end the prompt once its time is up (panic mode: also leave the reveal, and move a dropped holder's token on).
 *  A live room whose day file is gone ends, so its alarm cannot loop. True when the state changed. */
export function tick(s: RoomState, day: Day | undefined, now: number, rand: () => number = Math.random): boolean {
  if (!day) {
    if (s.phase !== "prompt" && s.phase !== "reveal") return false;
    s.phase = "done";
    s.deadline = 0;
    return true;
  }
  if (s.mode === "panic") return panicTick(s, day, now, rand);
  if (s.phase !== "prompt" || now < s.deadline) return false;
  endPrompt(s, day);
  return true;
}

export type From = { host: true } | { host: false; id: string };
export type Env = { now: number; days: Record<string, Day>; today: string; pick?: (n: number) => number; rand?: () => number };

/** One client message. Returns an error string, or null when it was applied. */
export function handle(s: RoomState, from: From, msg: Record<string, unknown>, env: Env): string | null {
  const { now } = env;
  const day = s.day ? env.days[s.day] : undefined;
  if (from.host) {
    if (msg.t === "start") {
      if (s.phase !== "lobby") return "already started";
      if (!s.players.length) return "no players yet";
      const fin = finishedDays(Object.keys(env.days), env.today);
      const pick = msg.day === "random" || msg.day === undefined ? fin[(env.pick ?? ((n) => Math.floor(Math.random() * n)))(fin.length)] : fin.find((d) => d === msg.day);
      if (!pick) return "no such finished day";
      const mode = msg.mode ?? "classic";
      if (mode !== "classic" && mode !== "panic") return "unknown mode";
      Object.assign(s, { phase: "prompt", mode, day: pick, number: env.days[pick].number, idx: 0, deadline: now + PROMPT_MS, guesses: {}, rows: [] });
      if (mode === "panic") startRound(s, -1, now, env.rand ?? Math.random); // the first to join holds the token
    } else if (msg.t === "next") {
      if (s.phase !== "reveal" || !day || s.mode === "panic") return "nothing to advance"; // panic mode advances by itself
      if (s.idx + 1 >= day.prompts.length) s.phase = "done";
      else Object.assign(s, { phase: "prompt", idx: s.idx + 1, deadline: now + PROMPT_MS, guesses: {}, rows: [] });
    } else if (msg.t === "kick") {
      const p = s.players.find((x) => x.id === msg.id);
      if (!p) return "no such player";
      s.players = s.players.filter((x) => x !== p);
      s.banned.push(p.device);
      delete s.guesses[p.id];
      if (s.mode === "panic") panicLeft(s, p);
    } else return "unknown message";
    return null;
  }
  if (msg.t !== "answer") return "unknown message";
  if (!s.players.some((p) => p.id === from.id)) return "not in this room";
  if (s.mode === "panic") return day ? panicAnswer(s, from.id, msg.guess, day, now) : "the round is over";
  if (s.phase !== "prompt" || now >= s.deadline) return "time is up";
  if (typeof msg.guess !== "string" || msg.guess.length > 100) return "bad answer";
  const g = msg.guess.trim();
  if (g) s.guesses[from.id] = g; else delete s.guesses[from.id]; // the last answer before the deadline counts
  return null;
}

/** What one socket may see. Answers and the answer list exist only from the reveal on; during a prompt a player sees only their own guess
 *  (panic mode: their own last accepted answer). */
export function viewFor(s: RoomState, from: From, env: Env) {
  const day = s.day ? env.days[s.day] : undefined;
  const panic = s.mode === "panic";
  const rank = standings(s.players, s.mode);
  const me = from.host ? undefined : s.players.find((p) => p.id === from.id);
  const shown = s.phase === "reveal" || s.phase === "done";
  const score = (p: Player) => ({ id: p.id, nick: p.nick, score: p.score, ...(panic && { panics: p.panics ?? 0 }) });
  // Panic mode's round, field by field: the fuse (and anything derived from it) must never be copied into a view.
  const r = panic ? s.round : undefined;
  const round = !r ? null
    : s.phase === "prompt" ? { watchdog: "armed", holder: r.holder, accepted: r.used.length }
    : s.phase === "reveal" ? { used: r.used, out: r.out }
    : null;
  return {
    t: "state",
    mode: s.mode ?? "classic",
    phase: s.phase,
    now: env.now,
    // A public countdown only: the classic prompt, or panic mode's reveal. A panic prompt has none.
    deadline: s.phase === (panic ? "reveal" : "prompt") ? s.deadline : 0,
    round,
    number: s.number || null,
    idx: s.idx,
    total: day?.prompts.length ?? 7,
    prompt: day && s.phase !== "lobby" && s.phase !== "done" ? day.prompts[s.idx].text : null,
    promptPlain: (day && s.phase === "prompt" && day.prompts[s.idx].plain) || null,
    promptBy: (day && s.phase !== "lobby" && s.phase !== "done" && day.prompts[s.idx].credit) || null,
    players: s.players.map((p) => ({ ...score(p), connected: p.connected })),
    answered: s.phase === "prompt" ? Object.keys(s.guesses).length : 0,
    rows: s.phase === "reveal" ? s.rows : [],
    top: shown ? rank.slice(0, 5).map(score) : [],
    standings: s.phase === "done" ? rank.map(score) : [],
    days: from.host && s.phase === "lobby" ? finishedDays(Object.keys(env.days), env.today).map((d) => ({ day: d, number: env.days[d].number })) : [],
    you: me && { id: me.id, nick: me.nick, score: me.score, rank: rank.indexOf(me) + 1, guess: s.phase === "prompt" ? s.guesses[me.id] ?? null : null, row: s.phase === "reveal" ? s.rows.find((x) => x.id === me.id) ?? null : null, hit: (s.phase === "prompt" && r && [...r.used].reverse().find((h) => h.id === me.id)) || null },
  };
}
