// LAN panic mode: one token, passed in join order, and a hidden watchdog fuse. Pure, like src/room-logic.ts, which calls in here.
// The server is the only clock: the fuse lives in the room state and no view ever carries it.
import { grade, matchAnswer } from "./logic.ts";
import type { Day } from "./logic.ts";
import type { Player, RoomState } from "./room-logic.ts";

export const FUSE_MIN_MS = 10000;
export const FUSE_MAX_MS = 30000;
export const FUSE_BONUS_MS = 3000;
export const BONUS_TIER = 4; // an answer of this tier or deeper winds the watchdog back
export const PANIC_REVEAL_MS = 8000;
export const DROP_GRACE_MS = 3000; // a holder who disconnects has this long to come back before the token moves on

/** One accepted answer of a round, in the order given. */
export type Hit = { id: string; nick: string; name: string; tier: number; ring: string; points: number; honeypot?: true; credit?: string };
export type Round = {
  holder: string; // player id
  turn: number; // the holder's join order: where the token goes next, even after a kick
  fuse: number; // when the watchdog fires, ms. SECRET
  drop?: number; // when a disconnected holder loses the token, ms
  used: Hit[];
  out: { id: string; nick: string } | null; // who got the kernel panic
};

/** The player after join order `after`, wrapping around. Connected players only, unless nobody is connected. */
export function nextPlayer(players: Player[], after: number): Player | undefined {
  const on = players.filter((p) => p.connected);
  const order = (on.length ? on : [...players]).sort((a, b) => a.n - b.n);
  return order.find((p) => p.n > after) ?? order[0];
}

/** Arms a new round for the current prompt; the token starts after join order `after`. With nobody left, the game ends. */
export function startRound(s: RoomState, after: number, now: number, rand: () => number): void {
  const p = nextPlayer(s.players, after);
  s.deadline = 0;
  if (!p) { s.phase = "done"; return; }
  s.phase = "prompt";
  s.round = { holder: p.id, turn: p.n, fuse: now + FUSE_MIN_MS + Math.floor(rand() * (FUSE_MAX_MS - FUSE_MIN_MS + 1)), used: [], out: null };
}

const pass = (s: RoomState, to: Player) => Object.assign(s.round!, { holder: to.id, turn: to.n, drop: undefined });

/** The holder's last socket closed: start the grace period. The fuse keeps burning. */
export function panicDropped(s: RoomState, id: string, now: number): void {
  if (s.phase === "prompt" && s.round?.holder === id) s.round.drop = now + DROP_GRACE_MS;
}

/** The holder's answer. A valid one nobody used this round scores and passes the token. Returns an error string, or null. */
export function panicAnswer(s: RoomState, id: string, guess: unknown, day: Day, now: number): string | null {
  const r = s.round;
  const p = s.players.find((x) => x.id === id);
  if (!p) return "not in this room";
  if (s.phase !== "prompt" || !r) return "the round is over";
  if (r.holder !== id) return "not your turn";
  if (now >= r.fuse) return "kernel panic";
  const a = typeof guess === "string" && guess.length <= 100 ? matchAnswer(guess, day.prompts[s.idx].answers) : null;
  if (!a || r.used.some((h) => h.name === a.name)) return "permission denied";
  const g = grade(a, a.tier);
  r.used.push({ id, nick: p.nick, name: a.name, tier: g.tier, ring: g.ringLabel, points: g.points, ...(g.honeypot && { honeypot: true as const }), ...(a.credit && { credit: a.credit }) });
  p.score += g.points;
  if (!g.honeypot) p.deep = Math.max(p.deep, g.tier); // a honeypot reaches no ring
  if (g.tier >= BONUS_TIER) r.fuse += FUSE_BONUS_MS; // a honeypot grades at tier 0: no bonus
  pass(s, nextPlayer(s.players, p.n)!);
  return null;
}

/** A kicked holder hands the token on; the fuse keeps burning. Call after the player has left `s.players`. */
export function panicLeft(s: RoomState, gone: Player): void {
  if (s.phase !== "prompt" || s.round?.holder !== gone.id) return;
  const next = nextPlayer(s.players, gone.n);
  if (next) pass(s, next);
  else s.phase = "done";
}

/** The alarm's job: fire the watchdog, then after the reveal start the next prompt. True when the state changed. */
export function panicTick(s: RoomState, day: Day, now: number, rand: () => number): boolean {
  const r = s.round!;
  if (s.phase === "prompt" && now >= r.fuse) {
    const p = s.players.find((x) => x.id === r.holder);
    if (p) { p.panics = (p.panics ?? 0) + 1; r.out = { id: p.id, nick: p.nick }; }
    s.phase = "reveal";
    s.deadline = now + PANIC_REVEAL_MS;
    return true;
  }
  if (s.phase === "prompt" && r.drop !== undefined && now >= r.drop) {
    r.drop = undefined;
    const holder = s.players.find((x) => x.id === r.holder);
    const next = holder && !holder.connected ? nextPlayer(s.players, holder.n) : undefined;
    if (next?.connected) pass(s, next); // with nobody else around, the token stays
    return true;
  }
  if (s.phase === "reveal" && now >= s.deadline) {
    if (s.idx + 1 >= day.prompts.length) { s.phase = "done"; s.deadline = 0; }
    else { s.idx++; startRound(s, r.turn, now, rand); } // the token starts after whoever panicked
    return true;
  }
  return false;
}
