// The Board Durable Object: one instance (idFromName("board")), its own class (migration v5). It holds only devices that joined.
// All the logic is in src/board-logic.ts. A board reply is cached in memory for 60 s, so a busy page costs one read a minute per board.
import { DurableObject } from "cloudflare:workers";
import { trialWeek } from "../public/box-logic.js";
import { badgesFor, boxHint, boxPass, boxSolve, boxStart, cleanBoardHandle, cleanLink, deviceOf, join, linkLabel, listProfiles, placeOf, placeOfBox, profileOf, record, remove, SCHEMA, top, topBox } from "./board-logic";
import type { Badge, BoxEntry, BoxScore, Exec, JoinResult, Kind, Objective, RunStats } from "./board-logic";

const CACHE_MS = 60000;
type Link = { href: string; label: string | null };
type Row = { rank: number; handle: string; link: Link | null; value: number; badges: Badge[]; solved?: number; minutes?: number };
export type BoardReply = {
  board: Kind; day: string; week?: number;
  rows: Row[];
  me: { handle: string; link: Link | null; badges: Badge[]; rank?: number; value?: number; solved?: number; minutes?: number; verify?: boolean } | null;
};

export class Board extends DurableObject {
  private exec: Exec;
  private cache = new Map<string, { at: number; rows: Row[] }>();
  constructor(ctx: DurableObjectState, e: Env) {
    super(ctx, e);
    this.exec = (q, ...a) => ctx.storage.sql.exec(q, ...a).toArray();
    ctx.storage.sql.exec(SCHEMA);
  }

  /** The profile of a device, or null. */
  me(device: string) {
    const p = profileOf(this.exec, device);
    return p ? { handle: p.handle, link: p.link, label: linkLabel(p.link), joined: p.joined, badges: badgesFor(this.exec, [device]).get(device) ?? [] } : null;
  }

  /** Join, or change the handle or link (once per UTC day). */
  join(device: string, handle: unknown, link: unknown, today: string): { ok: true } | { ok: false; error: string; status: number } {
    const h = cleanBoardHandle(handle), l = cleanLink(link);
    if (!h.ok) return { ...h, status: 400 };
    if (!l.ok) return { ...l, status: 400 };
    const r: JoinResult = join(this.exec, device, h.handle, l.link, today);
    if (r === "ok") { this.cache.clear(); return { ok: true }; }
    const err = {
      taken: ["that handle is taken", 409], limit: ["handle and link can change once per UTC day. try tomorrow", 429],
      cooldown: ["you left the board today. you can join again tomorrow", 429], full: ["the board is full right now", 503],
    }[r] as [string, number];
    return { ok: false, error: err[0], status: err[1] };
  }

  /** The player leaves: the profile and all its rows are deleted. */
  leave(device: string, today: string): boolean {
    this.cache.clear();
    return remove(this.exec, device, today, true);
  }

  /** The owner removes a profile by handle. */
  removeHandle(handle: string, today: string): boolean {
    const d = deviceOf(this.exec, handle);
    this.cache.clear();
    return d !== null && remove(this.exec, d, today, false);
  }

  profiles() {
    return listProfiles(this.exec);
  }

  /** Files a finished daily run. False when the device has no profile. */
  record(device: string, day: string, score: number, at: number, stats: RunStats): boolean {
    return record(this.exec, device, day, score, at, stats);
  }

  // ---------- the Exploitle board: the Worker has checked these answers, this only keeps the books ----------
  boxStart(device: string, week: number, trial: number, now: number): boolean {
    return boxStart(this.exec, device, week, trial, now);
  }
  boxHint(device: string, week: number, trial: number, objective: string, k: number, now: number): void {
    boxHint(this.exec, device, week, trial, objective, k, now);
  }
  boxSolve(device: string, week: number, trial: number, objectives: Objective[], ids: string[], now: number): BoxScore | null {
    return boxSolve(this.exec, device, week, trial, objectives, ids, now);
  }
  boxPass(device: string, week: number): void {
    boxPass(this.exec, device, week);
  }

  /** One board: the top rows (cached 60 s) and, for a joined device, its own place live. `day` is today's date; the box board uses its week. */
  read(kind: Kind, day: string, device: string | null): BoardReply {
    const week = trialWeek(Date.parse(day + "T12:00:00Z"));
    const key = kind === "box" ? `box:${week}` : `${kind}:${day}`;
    let c = this.cache.get(key);
    if (!c || Date.now() - c.at > CACHE_MS) {
      const entries = kind === "box" ? topBox(this.exec, week) : top(this.exec, kind, day);
      const badges = badgesFor(this.exec, entries.map((e) => e.device!));
      c = { at: Date.now(), rows: entries.map((r) => ({
        rank: r.rank, handle: r.handle, link: r.link ? { href: r.link, label: linkLabel(r.link) } : null, value: r.value, badges: badges.get(r.device!) ?? [],
        ...("solved" in r && { solved: (r as BoxEntry).solved, minutes: (r as BoxEntry).minutes }),
      })) };
      this.cache.set(key, c);
    }
    const p = device ? profileOf(this.exec, device) : undefined;
    let mine: { rank?: number; value?: number; solved?: number; minutes?: number; verify?: boolean } | null = null;
    if (p && device) {
      if (kind === "box") {
        const b = placeOfBox(this.exec, week, device);
        mine = b && { ...(b.rank !== undefined && { rank: b.rank }), value: b.value, solved: b.solved, minutes: b.minutes, ...(b.pending && { verify: true }) };
      } else mine = placeOf(this.exec, kind, day, device);
    }
    return {
      board: kind, day, ...(kind === "box" && { week }), rows: c.rows,
      me: p && device ? { handle: p.handle, link: p.link ? { href: p.link, label: linkLabel(p.link) } : null, badges: badgesFor(this.exec, [device]).get(device) ?? [], ...mine } : null,
    };
  }
}
