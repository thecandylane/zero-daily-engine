import { cardPage, parseCard, renderCard } from "./card";
import { DurableObject } from "cloudflare:workers";
import { DAYS } from "./days.gen";
import { SUS } from "./sus.gen";
import { TRIALS } from "./trials.gen";
import { trialGet, trialHint, trialPost, trialStart } from "./trial";
import type { MakeRec, Trial } from "./trial";
import { trialWeek } from "../public/box-logic.js";
import { PACKS } from "./packs.gen";
import { ROOM_RE, newRoomCode } from "./room-logic";
export { Room } from "./room";
export { Inbox } from "./inbox";
import { cleanHandle, cleanText, parseIdea, TEXT_MAX } from "./inbox-logic";
import { susGrade, susPublic } from "./sus";
import { boardScore, KINDS } from "./board-logic";
import type { Kind } from "./board-logic";
export { Board } from "./board";
import { beginPrompt, clockOf, lateNow, TIMER_SCHEMA } from "./timer-logic";
import { resolveSuggestion, SUGGESTION_SCHEMA } from "./suggestion-logic";
import type { Exec } from "./inbox-logic";
import { PROMPT_MS, msLeft, bandFor, bucketOf, per7, CODE_RE, DEVICE_RE, couldSay, depthLine, gateOn, grade, httpsOnly, lockedGrade, paidKind, siteverifyBody, TOKEN_OK, matchAnswer, matchGuess, MIN_COUNTED, newCode, normCode, percentile, practiceTier, tierFor, verifyStripe , tooBroad } from "./logic";
import type { Day, Pack } from "./logic";
import { BLIP_TIER, blipOf, CROWD, crowdMarks, freeDay, susNumber } from "../public/pure.js";
import { cleanRefQuery, loadRefs } from "./refs-logic";

// Secrets and optional vars that wrangler types does not know (secrets are set with `wrangler secret put`, never in the config).
// STRIPE_TEST "1" lets test-mode (livemode:false) events unlock; only ever pass it to a local `wrangler dev --var`, never deploy it.
type Cfg = { STRIPE_TEST?: string; PAYWALL?: string; PAY_UNLOCK?: string; PAY_UNLOCK_ID?: string; PAY_GIFT?: string; PAY_GIFT_ID?: string; PAY_TIP?: string; CONTACT_EMAIL?: string; STRIPE_WEBHOOK_SECRET?: string; ADMIN_TOKEN?: string; TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET?: string };

/** What a DayCounter instance counts: a day ("YYYY-MM-DD") or a pack ("pack:<id>"). */
const setOf = (key: string): Day | Pack => (key.startsWith("pack:") ? PACKS[key.slice(5)] : DAYS[key]);

// One instance per day id, and one per pack ("pack:<id>"). Counts answers per prompt per canonical answer; a device counts once per prompt.
// Rarity lives here, never in D1 (there is no D1).
export class DayCounter extends DurableObject {
  private sql: SqlStorage;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS seen(prompt TEXT, device TEXT, answer TEXT, PRIMARY KEY(prompt, device));
      CREATE TABLE IF NOT EXISTS counts(prompt TEXT, answer TEXT, n INTEGER, PRIMARY KEY(prompt, answer));
      CREATE TABLE IF NOT EXISTS devices(device TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, n INTEGER);
      CREATE TABLE IF NOT EXISTS lock(prompt TEXT, device TEXT, tier INTEGER, points INTEGER, PRIMARY KEY(prompt, device));
      CREATE TABLE IF NOT EXISTS dev(device TEXT PRIMARY KEY, total INTEGER, n INTEGER);
      CREATE TABLE IF NOT EXISTS hist(bucket INTEGER PRIMARY KEY, n INTEGER);
      CREATE TABLE IF NOT EXISTS verified(device TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS fin(device TEXT PRIMARY KEY, at INTEGER);
      CREATE TABLE IF NOT EXISTS ev(kind TEXT, device TEXT, PRIMARY KEY(kind, device));
      CREATE TABLE IF NOT EXISTS cc(cc TEXT PRIMARY KEY, n INTEGER);
      INSERT OR IGNORE INTO meta VALUES('done', 0);
    `);
    this.sql.exec(TIMER_SCHEMA + SUGGESTION_SCHEMA);
    // One-time backfill for a day that was counted before the players counter existed. Later wakes skip it.
    if (!this.sql.exec("SELECT 1 FROM meta WHERE k='players'").toArray().length) {
      this.sql.exec("INSERT OR IGNORE INTO devices SELECT DISTINCT device FROM seen");
      this.sql.exec("INSERT INTO meta SELECT 'players', COUNT(*) FROM devices");
    }
  }

  /** Distinct devices that have a counted answer today. One row read, no COUNT(*). */
  players(): number {
    return this.sql.exec("SELECT n FROM meta WHERE k='players'").one().n as number;
  }

  /** /api/today's numbers: one read of `meta`, and from CROWD players on the histogram for the map's crowd marks. */
  today(): { players: number; last: { ago: number; tier: number } | null; marks: { points: number; pct: number }[] } {
    const m: Record<string, number> = {};
    for (const r of this.sql.exec("SELECT k, n FROM meta WHERE k IN ('players','last_at','last_tier')")) m[r.k as string] = r.n as number;
    const players = m.players ?? 0;
    const marks = players >= CROWD ? crowdMarks(this.hist(), this.sql.exec("SELECT n FROM meta WHERE k='done'").one().n as number, players) : [];
    return { players, last: blipOf(m.last_at ?? 0, m.last_tier ?? 0, Date.now()), marks };
  }

  /** A person opened a shared link to a run of this day. */
  opened(): void {
    this.sql.exec("INSERT INTO meta VALUES('opens', 1) ON CONFLICT(k) DO UPDATE SET n=n+1");
  }

  /** A device pressed share, opened the unlock window from a lock card, or pressed the pay button. Once per device, kind and day. */
  event(kind: string, device: string): void {
    this.sql.exec("INSERT OR IGNORE INTO ev VALUES (?,?)", kind, device);
  }

  /** Owner view of one day: devices that scored an answer, devices that locked all 7, shared-link opens, the median finished score,
   *  devices per event kind, and players per country (a count per country, never a country per device). */
  stats() {
    const m: Record<string, number> = {};
    for (const r of this.sql.exec("SELECT k, n FROM meta WHERE k IN ('players','done','opens')")) m[r.k as string] = r.n as number;
    const done = m.done ?? 0;
    let seen = 0;
    const bucket = this.hist().findIndex((n) => (seen += n) * 2 >= done && done > 0);
    const ev: Record<string, number> = {};
    for (const r of this.sql.exec("SELECT kind, COUNT(*) AS n FROM ev GROUP BY kind")) ev[r.kind as string] = r.n as number;
    const countries = this.sql.exec("SELECT cc, n FROM cc ORDER BY n DESC, cc LIMIT 8").toArray().map((r) => ({ cc: r.cc as string, n: r.n as number }));
    return { players: m.players ?? 0, done, opens: m.opens ?? 0, median: bucket < 0 ? null : bucket * 10,
             shares: ev.share ?? 0, unlockClicks: ev.unlock ?? 0, buyClicks: ev.buy ?? 0, countries };
  }

  /** Finished players per score bucket. */
  private hist(): number[] {
    const hist = Array<number>(71).fill(0);
    for (const r of this.sql.exec("SELECT bucket, n FROM hist").toArray()) hist[r.bucket as number] = r.n as number;
    return hist;
  }

  /** Turnstile: this device passed the check for this day. */
  verify(device: string) {
    this.sql.exec("INSERT OR IGNORE INTO verified VALUES (?)", device);
  }
  isVerified(device: string): boolean {
    return this.sql.exec("SELECT 1 FROM verified WHERE device=?", device).toArray().length > 0;
  }

  private exec: Exec = (q, ...a) => this.sql.exec(q, ...a).toArray();

  /** Starts a prompt's server clock for a device (src/timer-logic.ts). Null unless the device locked every earlier prompt. */
  begin(prompt: string, before: string[], device: string, now: number): number | null {
    return beginPrompt(this.exec, prompt, before, device, now);
  }

  submit(day: string, promptId: string, device: string, guess: string | null, confirm: boolean, country: string, now?: number) {
    const prior = this.exec("SELECT 1 FROM seen WHERE prompt=? AND device=?", promptId, device).length > 0;
    const clock = now === undefined || guess === null ? null : clockOf(this.exec, promptId, device, now);
    if (!prior && clock === "none") return { startRequired: true };
    if (prior || clock === "locked" || clock === "late" || guess === null) {
      resolveSuggestion(this.exec, "play", promptId, device, null, false, null);
      return { result: this.play(day, promptId, null, device, country, now) };
    }
    const prompt = setOf(day).prompts.find((p) => p.id === promptId)!;
    const match = confirm ? null : matchGuess(guess, prompt.answers);
    const pending = resolveSuggestion(this.exec, "play", promptId, device, guess, confirm, match);
    if (pending.answer && prompt.answers.some((a) => a.name === pending.answer)) {
      return { result: this.play(day, promptId, pending.answer, device, country, now) };
    }
    return { suggest: pending.suggest, logMiss: !confirm && !pending.suggest };
  }

  practice(day: string, promptId: string, device: string, guess: string | null, confirm: boolean) {
    const prompt = DAYS[day].prompts.find((p) => p.id === promptId)!;
    const match = guess === null || confirm ? null : matchGuess(guess, prompt.answers);
    const pending = resolveSuggestion(this.exec, "practice", promptId, device, guess, confirm, match);
    return { suggest: pending.suggest, answer: pending.answer };
  }

  /** The most recent locked answer at ring -1 or deeper, as `{ago, tier}`; null when there has been none. */
  last(): { ago: number; tier: number } | null {
    const m = (k: string) => (this.sql.exec("SELECT n FROM meta WHERE k=?", k).toArray()[0]?.n as number) ?? 0;
    return blipOf(m("last_at"), m("last_tier"), Date.now());
  }

  /** Read-only: the count of one answer and the prompt's total. Never writes. */
  peek(prompt: string, answer: string): { count: number; total: number } {
    const count = (this.sql.exec("SELECT n FROM counts WHERE prompt=? AND answer=?", prompt, answer).toArray()[0]?.n as number) ?? 0;
    const total = (this.sql.exec("SELECT SUM(n) AS t FROM counts WHERE prompt=?", prompt).one().t as number) ?? 0;
    return { count, total };
  }

  /** True when this device locked this prompt as a miss. */
  missed(prompt: string, device: string): boolean {
    return this.sql.exec("SELECT 1 FROM lock WHERE prompt=? AND device=? AND tier=-1", prompt, device).toArray().length > 0;
  }

  /** Stores a prompt's result once (tier -1 and 0 points for a miss) and adds it to the device's running score.
   *  The device's last lock (`size` is the run's prompt count) files its total in the histogram and bumps `done`. Every step is a primary-key read or write. */
  private lockRow(prompt: string, device: string, tier: number, points: number, size: number): void {
    if (this.sql.exec("INSERT OR IGNORE INTO lock VALUES (?,?,?,?)", prompt, device, tier, points).rowsWritten === 0) return;
    this.sql.exec("INSERT INTO dev VALUES (?,?,1) ON CONFLICT(device) DO UPDATE SET total=total+?, n=n+1", device, points, points);
    const d = this.sql.exec("SELECT total, n FROM dev WHERE device=?", device).one();
    if (d.n === size) this.sql.exec("INSERT OR IGNORE INTO fin VALUES (?,?)", device, Date.now()); // when the run finished, for the board's ties
    // ponytail: a device with no counted answer (all misses) stays out of the curve and `done`, so all-miss bots cannot lift anyone's percentile.
    if (d.n === size && this.sql.exec("SELECT 1 FROM devices WHERE device=?", device).toArray().length) {
      this.sql.exec("INSERT INTO hist VALUES (?,1) ON CONFLICT(bucket) DO UPDATE SET n=n+1", bucketOf(per7(d.total as number, size)));
      this.sql.exec("UPDATE meta SET n=n+1 WHERE k='done'");
    }
  }

  /** A device's running score. A device with answers in `seen` but no `dev` row played before this code existed: its
   *  answers are locked once, here, at today's tiers (one primary-key lookup per prompt, and no writes when it never played). */
  private score(day: string, device: string): { total: number; n: number } {
    const row = () => this.sql.exec("SELECT total, n FROM dev WHERE device=?", device).toArray()[0] as { total: number; n: number } | undefined;
    let r = row();
    if (!r) {
      const { prompts } = setOf(day);
      for (const p of prompts) {
        const s = this.sql.exec("SELECT answer FROM seen WHERE prompt=? AND device=?", p.id, device).toArray()[0];
        if (!s) continue;
        const name = s.answer as string;
        if (name === "") this.lockRow(p.id, device, -1, 0, prompts.length);
        else {
          const { count, total } = this.peek(p.id, name);
          const a = p.answers.find((a) => a.name === name);
          const g = grade(a, tierFor(count / total, total, a?.tier ?? 0));
          this.lockRow(p.id, device, g.tier, g.points, prompts.length);
        }
      }
      r = row() ?? { total: 0, n: 0 };
    }
    return r;
  }

  /** Locks a prompt for a device: a counted answer (`name`) or a miss (`name` null). The first lock wins and a repeat gets
   *  it back, with the tier it had at answer time. Only a counted answer adds to counts and players. */
  play(day: string, promptId: string, name: string | null, device: string, country = "", now?: number) {
    // No awaits in here, so the whole method runs as one atomic step.
    const { prompts } = setOf(day);
    const prompt = prompts.find((p) => p.id === promptId)!;
    this.score(day, device); // backfills a pre-existing device before its first new lock
    let locked = true;
    if (!this.sql.exec("SELECT 1 FROM lock WHERE prompt=? AND device=?", promptId, device).toArray().length) {
      locked = false;
      if (now !== undefined && lateNow(this.exec, promptId, device, now)) name = null; // a late guess is a timeout (days only: packs pass no `now`)
      if (name === null) {
        this.sql.exec("INSERT OR IGNORE INTO seen VALUES (?,?,'')", promptId, device);
        this.lockRow(promptId, device, -1, 0, prompts.length);
      } else {
        this.sql.exec("INSERT OR IGNORE INTO seen VALUES (?,?,?)", promptId, device, name);
        this.sql.exec("INSERT INTO counts VALUES (?,?,1) ON CONFLICT(prompt,answer) DO UPDATE SET n=n+1", promptId, name);
        // First counted answer of this device today: bump the players counter once (a PK lookup, never a COUNT).
        if (!this.sql.exec("SELECT 1 FROM devices WHERE device=?", device).toArray().length) {
          this.sql.exec("INSERT INTO devices VALUES (?)", device);
          this.sql.exec("UPDATE meta SET n=n+1 WHERE k='players'");
          if (/^[A-Z]{2}$/.test(country)) this.sql.exec("INSERT INTO cc VALUES (?,1) ON CONFLICT(cc) DO UPDATE SET n=n+1", country);
        }
        const { count, total } = this.peek(promptId, name);
        const a = prompt.answers.find((a) => a.name === name);
        const { tier, points } = grade(a, tierFor(count / total, total, a?.tier ?? 0));
        this.lockRow(promptId, device, tier, points, prompts.length);
        // The taskbar's live blip: only the latest deep hit, a PK upsert on a rare event. No counts.
        if (tier >= BLIP_TIER) {
          this.sql.exec("INSERT INTO meta VALUES('last_at',?) ON CONFLICT(k) DO UPDATE SET n=excluded.n", Date.now());
          this.sql.exec("INSERT INTO meta VALUES('last_tier',?) ON CONFLICT(k) DO UPDATE SET n=excluded.n", tier);
        }
      }
    }
    const l = this.sql.exec("SELECT tier, points FROM lock WHERE prompt=? AND device=?", promptId, device).one();
    const mine = this.sql.exec("SELECT answer FROM seen WHERE prompt=? AND device=?", promptId, device).one().answer as string;
    const done = (this.sql.exec("SELECT n FROM dev WHERE device=?", device).one().n as number) === prompts.length;
    return { locked, done, name: mine === "" ? null : mine, tier: l.tier as number, points: l.points as number, ...this.peek(promptId, mine), players: this.players() };
  }

  /** "none" before the device started today's run, "running" once it has a clock or a lock, "done" with every prompt locked. */
  runState(day: string, device: string): "none" | "running" | "done" {
    const { prompts } = setOf(day);
    const n = (this.sql.exec("SELECT n FROM dev WHERE device=?", device).toArray()[0]?.n as number | undefined) ?? 0;
    if (n >= prompts.length) return "done";
    return n > 0 || prompts.some((p) => this.sql.exec("SELECT 1 FROM starts WHERE prompt=? AND device=?", p.id, device).toArray().length) ? "running" : "none";
  }

  /** A finished run as the board scores it (the giveaway answers at 0), with when it finished; null while unfinished. */
  boardRun(day: string, device: string): { score: number; at: number; real: number; deep: number; misses: number } | null {
    if (this.runState(day, device) !== "done") return null;
    const { prompts } = setOf(day);
    const rows = prompts.map((p) => {
      const l = this.sql.exec("SELECT tier, points FROM lock WHERE prompt=? AND device=?", p.id, device).one();
      const a = this.sql.exec("SELECT answer FROM seen WHERE prompt=? AND device=?", p.id, device).toArray()[0]?.answer as string | undefined;
      return { answer: a ? a : null, points: l.points as number, tier: l.tier as number };
    });
    const at = this.sql.exec("SELECT at FROM fin WHERE device=?", device).toArray()[0]?.at as number | undefined;
    // The run as it really was, for the badges: real points, the deepest tier (a honeypot is tier 0) and the misses (tier -1).
    return {
      score: boardScore(rows, prompts.map((p) => couldSay(p.answers).map((c) => c.name))), at: at ?? Date.now(),
      real: rows.reduce((n, r) => n + r.points, 0), deep: Math.max(...rows.map((r) => r.tier)), misses: rows.filter((r) => r.tier === -1).length,
    };
  }

  /** The finished-dive screen's data for one device on one day; null when `needDone` and the device has not locked every prompt. */
  board(day: string, device: string, needDone: boolean) {
    const s = this.score(day, device);
    const set = setOf(day);
    const finished = s.n === set.prompts.length;
    if (needDone && !finished) return null;
    const hist = this.hist();
    const done = this.sql.exec("SELECT n FROM meta WHERE k='done'").one().n as number;
    const prompts = set.prompts.map((p) => {
      const counts = new Map(this.sql.exec("SELECT answer, n FROM counts WHERE prompt=?", p.id).toArray().map((r) => [r.answer as string, r.n as number]));
      let total = 0;
      for (const n of counts.values()) total += n;
      const l = this.sql.exec("SELECT tier, points FROM lock WHERE prompt=? AND device=?", p.id, device).toArray()[0];
      const own = l && (l.tier as number) >= 0 ? (this.sql.exec("SELECT answer FROM seen WHERE prompt=? AND device=?", p.id, device).one().answer as string) : null;
      const answers = p.answers.map((a) => {
        const n = counts.get(a.name) ?? 0;
        // The player's own answer shows the tier it was locked at; every other answer shows what it is worth now, by the live rule
        // (tierFor) once anyone chose it or the prompt has MIN_COUNTED answers; an answer nobody chose keeps its curated tier.
        const g = a.name === own ? lockedGrade(l.tier as number, l.points as number) : grade(a, n > 0 || total >= MIN_COUNTED ? tierFor(n / total, total, a.tier) : a.tier);
        return { name: a.name, ...g, n, ...(a.credit && { credit: a.credit }), ...(a.name === own && { own: true }), ...((a.tier === 5 || a.name === own) && { blurb: a.blurb, source: a.source }) };
      });
      answers.sort((x, y) => y.n - x.n || y.tier - x.tier || x.name.localeCompare(y.name));
      const m = own === null ? null : answers.find((a) => a.name === own)!;
      return {
        id: p.id,
        text: p.text,
        ...(p.credit && { credit: p.credit }),
        points: (l?.points as number) ?? 0,
        mine: m && { name: m.name, tier: m.tier, ringLabel: m.ringLabel, points: m.points, ...(m.honeypot && { honeypot: true }), ...(m.credit && { credit: m.credit }), others: m.n - 1 },
        answers,
      };
    });
    const scaled = per7(s.total, set.prompts.length);
    const band = finished ? bandFor(scaled) : null;
    return {
      day,
      ...("number" in set && { number: set.number }),
      players: this.players(),
      done,
      finished,
      total: finished ? s.total : null,
      band: band && { name: band.name, tag: band.tag },
      depth: finished ? depthLine(s.total) : null,
      percentile: finished ? percentile(hist, scaled, done) : null,
      hist,
      prompts,
    };
  }

  /** Top answers per prompt, for the reveal of a finished day. */
  tops(limit: number): Record<string, { name: string; count: number; total: number }[]> {
    const out: Record<string, { name: string; count: number; total: number }[]> = {};
    const totals: Record<string, number> = {};
    const rows = this.sql.exec("SELECT prompt, answer, n FROM counts ORDER BY prompt, n DESC").toArray();
    for (const r of rows) totals[r.prompt as string] = (totals[r.prompt as string] ?? 0) + (r.n as number);
    for (const r of rows) {
      const list = (out[r.prompt as string] ??= []);
      if (list.length < limit) list.push({ name: r.answer as string, count: r.n as number, total: totals[r.prompt as string] });
    }
    return out;
  }
}

// Two instances of one class: idFromName("ledger") holds who has paid and the restore codes; idFromName("feedback") holds the suggestions
// and ratings, so unauthenticated feedback traffic never queues behind a paid unlock. Each only ever uses its own tables.
// ponytail: one object serialises every paywalled request's entitlement lookup; shard by device hash if that ever shows.
export class Ledger extends DurableObject {
  private sql: SqlStorage;
  constructor(ctx: DurableObjectState, e: Env) {
    super(ctx, e);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS unlocks(code TEXT PRIMARY KEY, session TEXT UNIQUE, at INTEGER);
      CREATE TABLE IF NOT EXISTS devices(device TEXT PRIMARY KEY, code TEXT, at INTEGER);
      CREATE INDEX IF NOT EXISTS devices_code ON devices(code, at);
      CREATE TABLE IF NOT EXISTS fbcap(day TEXT PRIMARY KEY, n INTEGER);
      CREATE TABLE IF NOT EXISTS suggestions(id INTEGER PRIMARY KEY, at INTEGER, day TEXT, device TEXT, text TEXT, UNIQUE(day, device));
      CREATE TABLE IF NOT EXISTS ratings(day TEXT, device TEXT, stars INTEGER, PRIMARY KEY(day, device));
    `);
  }

  has(device: string): boolean {
    return this.sql.exec("SELECT 1 FROM devices WHERE device=?", device).toArray().length > 0;
  }

  /** The Stripe webhook's call: one code per checkout session (a retry gets the same one), linked to the paying device when the link carried one. */
  grant(session: string, device: string | null): string {
    let code = this.sql.exec("SELECT code FROM unlocks WHERE session=?", session).toArray()[0]?.code as string | undefined;
    if (!code) {
      code = newCode();
      this.sql.exec("INSERT INTO unlocks VALUES (?,?,?)", code, session, Date.now());
    }
    if (device) this.sql.exec("INSERT OR REPLACE INTO devices VALUES (?,?,?)", device, code, Date.now());
    return code;
  }

  /** Note: answers for any session in unlocks, unlock purchases included (/api/unlock?session= gives the same code), so "gift" is
   *  only the page it serves, not a stored kind; a kind column would need a migration. */
  /** The gift page's check: the restore code for a gift checkout session, or null while the webhook has not landed. Links no device. */
  giftCode(session: string): string | null {
    return (this.sql.exec("SELECT code FROM unlocks WHERE session=?", session).toArray()[0]?.code as string | undefined) ?? null;
  }

  /** The unlock window's check. The buyer's own checkout session id is proof of purchase: a device that presents it is linked to
   *  that unlock (through restore(), so the device cap applies) and gets the code, whatever device id the webhook saw. */
  status(device: string, session: string | null): { unlocked: boolean; code?: string } {
    const code = this.sql.exec("SELECT code FROM devices WHERE device=?", device).toArray()[0]?.code as string | undefined;
    if (session) {
      const u = this.sql.exec("SELECT code FROM unlocks WHERE session=?", session).toArray()[0]?.code as string | undefined;
      if (u && this.restore(device, u)) return { unlocked: true, code: u };
    }
    return code ? { unlocked: true } : { unlocked: false };
  }

  /** Links a device to a code. False for an unknown code. A code holds 5 devices: the sixth replaces the oldest link, so a lost
   *  phone never locks the buyer out of their own purchase. */
  restore(device: string, code: string): boolean {
    if (!this.sql.exec("SELECT 1 FROM unlocks WHERE code=?", code).toArray().length) return false;
    if (this.sql.exec("SELECT 1 FROM devices WHERE device=? AND code=?", device, code).toArray().length) return true;
    if ((this.sql.exec("SELECT COUNT(*) AS n FROM devices WHERE code=?", code).one().n as number) >= 5) {
      this.sql.exec("DELETE FROM devices WHERE device=(SELECT device FROM devices WHERE code=? ORDER BY at LIMIT 1)", code);
    }
    this.sql.exec("INSERT OR REPLACE INTO devices VALUES (?,?,?)", device, code, Date.now());
    return true;
  }

  /** Counts a feedback call against the day's cap; false past it. One counter row, so this is a primary-key write. */
  private room(day: string): boolean {
    // ponytail: 5,000 feedback writes a day across everyone; per-IP limits and Turnstile are the real fix.
    return (this.sql.exec("INSERT INTO fbcap VALUES (?,1) ON CONFLICT(day) DO UPDATE SET n=n+1 RETURNING n", day).one().n as number) <= 5000;
  }

  /** One idea per device per UTC day. */
  suggest(device: string, day: string, text: string): "ok" | "dup" | "cap" {
    if (!this.room(day)) return "cap";
    return this.sql.exec("INSERT OR IGNORE INTO suggestions VALUES (NULL,?,?,?,?)", Date.now(), day, device, text).rowsWritten > 0 ? "ok" : "dup";
  }

  rate(device: string, day: string, stars: number): boolean {
    if (!this.room(day)) return false;
    this.sql.exec("INSERT OR REPLACE INTO ratings VALUES (?,?,?)", day, device, stars);
    return true;
  }

  /** Owner view of the unlocks: the count, and with a Stripe checkout session id (visible in the Stripe dashboard) its restore code,
   *  when it was paid and how many devices are linked. For support requests: there is no email restore. */
  unlockInfo(session: string | null) {
    const n = this.sql.exec("SELECT COUNT(*) AS n FROM unlocks").one().n as number;
    const u = session ? this.sql.exec("SELECT code, at FROM unlocks WHERE session=?", session).toArray()[0] : undefined;
    const devices = u ? (this.sql.exec("SELECT COUNT(*) AS n FROM devices WHERE code=?", u.code as string).one().n as number) : 0;
    return { unlocks: n, ...(session && { lookup: u ? { code: u.code, at: new Date(u.at as number).toISOString(), devices } : null }) };
  }

  /** Owner view of the feedback: 200 suggestions older than `before` (an id), newest first, and per-day rating counts and averages. */
  feedback(before: number) {
    return {
      suggestions: this.sql.exec("SELECT id, at, day, text FROM suggestions WHERE id<? ORDER BY id DESC LIMIT 200", before).toArray().map((r) => ({ id: r.id, at: new Date(r.at as number).toISOString(), day: r.day, text: r.text })),
      // ponytail: scans the ratings table; fine for an owner-only page, keep per-day counters if it grows past ~1M rows.
      ratings: this.sql.exec("SELECT day, COUNT(*) AS n, AVG(stars) AS avg FROM ratings GROUP BY day ORDER BY day DESC LIMIT 60").toArray().map((r) => ({ day: r.day, n: r.n, avg: Math.round((r.avg as number) * 100) / 100 })),
    };
  }
}

/** Constant-time string compare: hash both sides to equal length, then timingSafeEqual. */
async function same(a: string, b: string): Promise<boolean> {
  const e = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", e.encode(a)), crypto.subtle.digest("SHA-256", e.encode(b))]);
  // ponytail: timingSafeEqual is a Workers extension the bundled types lack.
  return (crypto.subtle as unknown as { timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean }).timingSafeEqual(x, y);
}

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

const isoDay = (d = new Date()) => d.toISOString().slice(0, 10);

/** Same JSON body shape for a day's prompts, without answers. */
const promptsOf = (d: Day | Pack) => d.prompts.map((p) => ({ id: p.id, text: p.text, ...(p.plain && { plain: p.plain }), ...(p.credit && { credit: p.credit }) }));

/** What a page from before the server timer shows as the prompt, so an open old tab reads a clear message and not a blank. */
const STALE_TEXT = "This page is out of date. Reload zero.lookit.space to keep playing.";

/** A day's 0day answer as the reveal shows it. */
const gemOf = (a: Day["prompts"][number]["answers"][number]) => ({ name: a.name, blurb: a.blurb, source: a.source, ...(a.credit && { credit: a.credit }) });

/** Today's file; else the latest file dated on or before today; else the earliest, so the prototype always plays. */
function playing(): Day {
  const keys = Object.keys(DAYS).sort();
  const today = isoDay();
  const key = keys.filter((k) => k <= today).pop() ?? keys[0];
  return DAYS[key];
}

const readJson = async (req: Request): Promise<Record<string, unknown> | null> => {
  try {
    const b = await req.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Cloudflare Turnstile siteverify (developers.cloudflare.com/turnstile/get-started/server-side-validation/): "ok", "fail", or "down" when Cloudflare cannot be reached. */
async function siteverify(cfg: Cfg, token: string, ip: string | null): Promise<"ok" | "fail" | "down"> {
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: siteverifyBody(cfg.TURNSTILE_SECRET!, token, ip),
      signal: AbortSignal.timeout(5000),
    });
    const j = (await r.json()) as { success?: boolean; hostname?: string };
    return j.success === true && ["zero.lookit.space", "localhost"].includes(j.hostname ?? "") ? "ok" : "fail";
  } catch {
    return "down";
  }
}

/** The Turnstile check on a form post while the gate is on: the error reply, or null when the request may go on. */
async function gate(cfg: Cfg, req: Request, token: unknown): Promise<Response | null> {
  if (!gateOn(cfg.TURNSTILE_SITE_KEY, cfg.TURNSTILE_SECRET)) return null;
  if (!TOKEN_OK(token)) return json({ error: "bad request" }, 400);
  const v = await siteverify(cfg, token, req.headers.get("CF-Connecting-IP"));
  return v === "ok" ? null : json({ error: v === "down" ? "verify unavailable" : "verify failed" }, v === "down" ? 503 : 403);
}

/** The owner-only reads: the reply that refuses the request, or null for the owner. Unset ADMIN_TOKEN: the route does not exist. */
async function notOwner(cfg: Cfg, req: Request): Promise<Response | null> {
  if (!cfg.ADMIN_TOKEN) return json({ error: "not found" }, 404);
  return (await same(req.headers.get("authorization") ?? "", `Bearer ${cfg.ADMIN_TOKEN}`)) ? null : json({ error: "unauthorized" }, 401);
}

/** Link-preview fetchers and crawlers; an empty user agent counts as one. */
const PREVIEW_RE = /bot|crawl|spider|preview|facebookexternalhit|slack|discord|whatsapp|telegram|linkedin|twitter|embed|curl|^$/i;
const SESSION_RE = /^cs_[A-Za-z0-9_]{8,200}$/;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const cfg = env as unknown as Cfg;
    const ns = env.DAY_COUNTER;
    const counter = (day: string) => ns.get(ns.idFromName(day));
    const ledgerNs = env.LEDGER;
    const ledger = () => ledgerNs.get(ledgerNs.idFromName("ledger"));
    const feedback = () => ledgerNs.get(ledgerNs.idFromName("feedback"));
    // Misses and claims shard by day (the owner reads one day at a time), so one object never takes every guess; ideas stay in one.
    const inbox = (day?: string) => env.INBOX.get(env.INBOX.idFromName(day ? `inbox:${day}` : "inbox"));
    const ip = req.headers.get("CF-Connecting-IP") ?? ""; // the Inbox stores a salted hash for its per-address caps and deletes it, with the salt, after the day
    // A finished day: before today, and not the day /api/today is falling back to. Checked before any lookup, so the
    // status never says which future day files exist.
    const over = (day: string) => day < isoDay() && day !== playing().day;
    // Locked unless PAYWALL is exactly "0": everything outside today (Unlimited, the archive, past reveals and catches) needs a paid
    // device, and a missing or mistyped var fails closed. "0" opens everything (testing).
    // One finished day per UTC day is free for every device (the taste of the unlock), picked from the date alone.
    // lazy: only the archive, practice and catch branches need it, and each call to over() sorts the keys.
    let freeV: string | null | undefined;
    const free = () => (freeV === undefined ? (freeV = freeDay(Object.keys(DAYS).filter(over), Date.now())) : freeV);
    const locked = async (device: unknown, day?: string) =>
      cfg.PAYWALL !== "0" && day !== free() && !(typeof device === "string" && DEVICE_RE.test(device) && (await ledger().has(device)));
    const LOCKED = { error: "unlock required" };
    const board = () => env.BOARD.get(env.BOARD.idFromName("board"));
    const gateWanted = gateOn(cfg.TURNSTILE_SITE_KEY, cfg.TURNSTILE_SECRET);
    // The Exploitle board's books: only for a joined device (the Board ignores any other), and its score enters the board once
    // the device holds a Turnstile pass (the daily's `verified` table, the same human check).
    const boxRec = (device: unknown): MakeRec => (week: number, t: Trial) => {
      if (typeof device !== "string" || !DEVICE_RE.test(device)) return null;
      const pass = async () => { if (!gateWanted || (await counter(playing().day).isVerified(device))) await board().boxPass(device, week); };
      return {
        start: async () => { await board().boxStart(device, week, t.n, Date.now()); await pass(); },
        hint: async (o, k) => { await board().boxHint(device, week, t.n, o, k, Date.now()); },
        solve: async (ids) => {
          const score = await board().boxSolve(device, week, t.n, t.objectives.map((o) => ({ id: o.id, points: o.points })), ids, Date.now());
          if (score) await pass();
          return score;
        },
      };
    };

    // Files today's finished run for a joined device. "verify": it needs today's Turnstile pass first.
    const fileRun = async (device: string): Promise<"none" | "verify" | "unfinished" | "ok"> => {
      const day = playing().day;
      if (!(await board().me(device))) return "none";
      if (gateWanted && !(await counter(day).isVerified(device))) return "verify";
      const run = await counter(day).boardRun(day, device);
      if (!run) return "unfinished";
      await board().record(device, day, run.score, run.at, { real: run.real, deep: run.deep, misses: run.misses });
      return "ok";
    };


    if ((url.pathname.startsWith("/s/") || url.pathname.startsWith("/og/")) && req.method === "GET") {
      const og = url.pathname.startsWith("/og/");
      const id = og ? url.pathname.slice(4).replace(/\.png$/, "") : url.pathname.slice(3);
      const card = parseCard(id);
      if (!card || (og && !url.pathname.endsWith(".png"))) return new Response("not found", { status: 404 });
      if (card.number > playing().number) return new Response("not found", { status: 404 });
      if (og) {
        const cache = (caches as unknown as { default: Cache }).default;
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = new Response(await renderCard(card), { headers: { "content-type": "image/png", "cache-control": "public, max-age=31536000, immutable" } });
        ctx.waitUntil(cache.put(req, res.clone()));
        return res;
      }
      // Count people, not the preview fetchers of chat and social apps. Never blocks or fails the page.
      const day = Object.keys(DAYS).find((k) => DAYS[k].number === card.number);
      if (day && !PREVIEW_RE.test(req.headers.get("user-agent") ?? "bot")) ctx.waitUntil(counter(day).opened().catch(() => {}));
      return new Response(cardPage(id, card), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" } });
    }

    if (url.pathname === "/api/today" && req.method === "GET") {
      const d = playing();
      // a counter hiccup must not stop the game
      const { players, last, marks } = await counter(d.day).today().catch(() => ({ players: 0, last: null, marks: [] }));
      const tomorrow = DAYS[isoDay(new Date(Date.now() + 864e5))];
      // No prompt text: it comes from /api/start, when this device's clock starts. A page from before this change shows the placeholder.
      return json({ day: d.day, number: d.number, prompts: d.prompts.map((p) => ({ id: p.id, text: STALE_TEXT })), players, last, marks, next: tomorrow?.teaser ?? null });
    }

    // ref-radar search. The page cannot call ref.lookit.space (no CORS). q only: no device id, no answers.
    // One hour in the Cache API (developers.cloudflare.com/workers/runtime-apis/cache/). Errors stay uncached.
    if (url.pathname === "/api/refs" && req.method === "GET") {
      const q = cleanRefQuery(url.searchParams.get("q"));
      if (!q) return json({ error: "bad request" }, 400);
      const key = new Request(new URL(`/api/refs/v2?q=${encodeURIComponent(q)}`, url.origin));
      // caches.default is the edge cache. The DOM CacheStorage type this project also loads has no `default`.
      const edge = (caches as { default?: Cache }).default;
      let cached: Response | undefined;
      try { cached = await edge?.match(key); } catch { cached = undefined; }
      if (cached) return cached;
      const out = await loadRefs(q, (href, init) => fetch(href, init), AbortSignal.timeout(9000)); // ref-radar search embeds the query: about 3 s cold
      if (out.down) return json({ hits: [], down: true });
      if (out.partial) return json({ hits: out.hits });
      const res = Response.json({ hits: out.hits }, { headers: { "cache-control": "public, max-age=3600" } });
      if (edge) ctx.waitUntil(edge.put(key, res.clone()).catch(() => {}));
      return res;
    }

    // Public config: the one Payment Link URL (https only), whether the paywall is on, and the contact address if one is set.
    if (url.pathname === "/api/config" && req.method === "GET") {
      return json({
        paywall: cfg.PAYWALL !== "0",
        payUnlock: httpsOnly(cfg.PAY_UNLOCK),
        payGift: httpsOnly(cfg.PAY_GIFT),
        payTip: httpsOnly(cfg.PAY_TIP),
        contact: cfg.CONTACT_EMAIL || null,
        // The public site key, only while the gate is on (both key and secret set); the page then runs the widget.
        turnstile: gateOn(cfg.TURNSTILE_SITE_KEY, cfg.TURNSTILE_SECRET) ? cfg.TURNSTILE_SITE_KEY : null,
      });
    }

    // Turnstile pass for today: checks the widget token with Cloudflare, then marks the device verified in today's DayCounter.
    // Source: developers.cloudflare.com/turnstile/get-started/server-side-validation/ (tokens last 300 s, single use).
    if (url.pathname === "/api/verify" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device) || !TOKEN_OK(b.token)) return json({ error: "bad request" }, 400);
      if (!gateOn(cfg.TURNSTILE_SITE_KEY, cfg.TURNSTILE_SECRET)) return json({ ok: true });
      const v = await siteverify(cfg, b.token, req.headers.get("CF-Connecting-IP"));
      if (v === "down") return json({ error: "verify unavailable" }, 503);
      if (v === "fail") return json({ error: "verify failed" }, 403);
      await counter(playing().day).verify(b.device);
      ctx.waitUntil(board().boxPass(b.device, trialWeek(Date.now())).catch(() => {})); // a box score waiting for the pass enters the board
      ctx.waitUntil(fileRun(b.device).catch(() => {})); // a joined device that had no pass when it finished gets its run filed now
      return json({ ok: true });
    }

    // LAN party: POST creates a room (Turnstile token needed while the gate is on, so rooms cannot be farmed), GET .../ws joins its WebSocket.
    // ponytail: no Origin check on the upgrade; a room is only reachable by its code and a socket does nothing until it says hello with a device id.
    if (url.pathname === "/api/room" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      const refused = await gate(cfg, req, b.token);
      if (refused) return refused;
      for (let i = 0; i < 5; i++) {
        const code = newRoomCode();
        if (await env.ROOM.get(env.ROOM.idFromName(code)).create(b.device)) return json({ code });
      }
      return json({ error: "no free room code, try again" }, 503);
    }
    const rm = /^\/api\/room\/([A-Z]{4})\/ws$/.exec(url.pathname);
    if (rm && req.method === "GET") {
      if (!ROOM_RE.test(rm[1])) return json({ error: "not found" }, 404);
      if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("expected websocket", { status: 426 });
      return env.ROOM.get(env.ROOM.idFromName(rm[1])).fetch(req);
    }

    // sus.exe: only today's file exists for the player; labels never leave except as the reply to a call.
    if (url.pathname === "/api/sus/today" && req.method === "GET") {
      const day = isoDay(), items = SUS[day];
      return items ? json({ day, number: susNumber(day), items: susPublic(items) }) : json({ error: "no sus today" }, 404);
    }
    if (url.pathname === "/api/sus/answer" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.day !== "string" || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      const items = b.day === isoDay() ? SUS[b.day] : undefined;
      const r = items && susGrade(items, b.id, b.call);
      return r ? json(r) : json({ error: "bad request" }, 400);
    }

    // Exploitle: this week's trial is free, past ones need the unlock. Answers and lessons stay here (src/trial.ts).
    if (url.pathname === "/api/trial" && req.method === "GET") {
      const r = await trialGet(TRIALS, Date.now(), url.searchParams.get("n"), () => locked(url.searchParams.get("device")));
      return json(r.body, r.status);
    }
    if (url.pathname === "/api/trial/answer" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      const r = await trialPost(TRIALS, Date.now(), b, () => locked(b.device), boxRec(b.device));
      return json(r.body, r.status);
    }
    // Hints leave the public trial: the page asks for hint k of an objective, and the Worker notes it for the board's score.
    if ((url.pathname === "/api/trial/hint" || url.pathname === "/api/trial/start") && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      const r = await (url.pathname === "/api/trial/hint" ? trialHint : trialStart)(TRIALS, Date.now(), b, () => locked(b.device), boxRec(b.device));
      return json(r.body, r.status);
    }

    // Finished days for Unlimited: the list, or one day's prompt texts. Never answers.
    if (url.pathname === "/api/archive" && req.method === "GET") {
      const day = url.searchParams.get("day");
      const device = url.searchParams.get("device");
      if (day === null) {
        const lk = await locked(device);
        const days = Object.keys(DAYS).sort().reverse().filter(over);
        const fd = free();
        return json({ days: days.map((k) => ({ day: k, number: DAYS[k].number, locked: lk && k !== fd, ...(k === fd && { free: true }) })) });
      }
      if (!over(day)) return json({ error: "day not over" }, 403);
      if (!Object.hasOwn(DAYS, day)) return json({ error: "no such day" }, 404);
      if (await locked(device, day)) return json(LOCKED, 402);
      return json({ day, number: DAYS[day].number, prompts: promptsOf(DAYS[day]) });
    }

    // Practice on a finished day. It never writes counts, so practice cannot move a rarity.
    if (url.pathname === "/api/practice" && req.method === "POST") {
      const b = await readJson(req);
      const miss = b?.miss === true; // a skip: nothing is locked in practice, the reply only carries examples
      if (!b || typeof b.day !== "string" || typeof b.promptId !== "string" || (!miss && (typeof b.guess !== "string" || b.guess.length > 100))) {
        return json({ error: "bad request" }, 400);
      }
      if (!over(b.day)) return json({ error: "day not over" }, 403);
      if (!Object.hasOwn(DAYS, b.day)) return json({ error: "no such day" }, 404);
      if (await locked(b.device, b.day)) return json(LOCKED, 402);
      const prompt = DAYS[b.day].prompts.find((p) => p.id === b.promptId);
      if (!prompt) return json({ error: "unknown prompt" }, 400);
      let hit;
      if (typeof b.device === "string" && DEVICE_RE.test(b.device)) {
        const pending = await counter(b.day).practice(b.day, prompt.id, b.device, miss ? null : b.guess as string, !miss && b.confirm === true);
        if (pending.suggest) return json({ valid: false, suggest: pending.suggest });
        hit = prompt.answers.find((a) => a.name === pending.answer);
      } else if (!miss && b.confirm !== true) {
        // Anonymous practice still accepts exact guesses. Corrections need a device to bind the confirmation.
        const match = matchGuess(b.guess as string, prompt.answers);
        if (match?.exact) hit = match.answer;
      }
      if (miss) return json({ valid: false, miss: true, could: couldSay(prompt.answers) });
      if (!hit) return json({ valid: false });
      const { count, total } = await counter(b.day).peek(prompt.id, hit.name);
      const tier = practiceTier(count, total, hit.tier);
      const { points: _, ...g } = grade(hit, tier); // practice shows no points
      return json({ valid: true, name: hit.name, ...g, blurb: hit.blurb, ...(hit.credit && { credit: hit.credit }), practice: true });
    }

    // Packs: themed sets behind the unlock, playable any time, once per device. The list carries no prompts and no answers.
    if (url.pathname === "/api/packs" && req.method === "GET") {
      const lk = await locked(url.searchParams.get("device"));
      return json({ packs: Object.values(PACKS).map((p) => ({ id: p.id, name: p.name, count: p.prompts.length, locked: lk })) });
    }

    // One pack's prompt texts, for an unlocked device.
    if (url.pathname === "/api/pack" && req.method === "GET") {
      const id = url.searchParams.get("pack") ?? "";
      if (!Object.hasOwn(PACKS, id)) return json({ error: "no such pack" }, 404);
      if (await locked(url.searchParams.get("device"))) return json(LOCKED, 402);
      const p = PACKS[id];
      return json({ pack: p.id, name: p.name, prompts: promptsOf(p), players: await counter(`pack:${id}`).players().catch(() => 0) });
    }

    // Usage counters for the owner's stats: one row per device, kind and day. No reply body, nothing read back.
    if (url.pathname === "/api/ev" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device) || !["share", "unlock", "buy"].includes(b.kind as string)) return json({ error: "bad request" }, 400);
      ctx.waitUntil(counter(playing().day).event(b.kind as string, b.device).catch(() => {}));
      return new Response(null, { status: 204 });
    }

    // ---------- boards: only devices that joined are ever stored (src/board-logic.ts) ----------
    if (url.pathname === "/api/board" && req.method === "GET") {
      const kind = url.searchParams.get("b") ?? "";
      const device = url.searchParams.get("device") ?? "";
      if (!(KINDS as readonly string[]).includes(kind)) return json({ error: "bad request" }, 400);
      const dev = DEVICE_RE.test(device) ? device : null;
      const day = playing().day;
      // No score or rank of anyone inside a run: a device that has started today's run sees the boards once it has finished.
      if (dev && (await counter(day).runState(day, dev)) === "running") return json({ hold: true });
      return json(await board().read(kind as Kind, kind === "box" ? isoDay() : day, dev));
    }
    // This device's profile and today's standing. `verify`: finished and joined, but the Turnstile pass is still missing.
    if (url.pathname === "/api/board/me" && req.method === "GET") {
      const device = url.searchParams.get("device") ?? "";
      if (!DEVICE_RE.test(device)) return json({ error: "bad request" }, 400);
      const day = playing().day;
      const me = await board().me(device);
      if (!me) return json({ joined: false });
      const state = await counter(day).runState(day, device);
      if (state === "running") return json({ ...me, joined: true, state, hold: true });
      const mine = (await board().read("today", day, device)).me;
      const verify = state === "done" && mine?.rank === undefined && gateWanted && !(await counter(day).isVerified(device));
      return json({ ...me, joined: true, state, ...(mine?.rank !== undefined && { rank: mine.rank, score: mine.value }), ...(verify && { verify: true }) });
    }
    if (url.pathname === "/api/board/join" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      // The human check, once, when joining (the page runs the widget on this 403 and asks again).
      if (gateWanted && !(await counter(playing().day).isVerified(b.device))) return json({ error: "verify" }, 403);
      const r = await board().join(b.device, b.handle, b.link, isoDay());
      if (!r.ok) return json({ error: r.error }, r.status as 400);
      await fileRun(b.device).catch(() => {}); // a run finished earlier today counts from the day they join
      return json({ ok: true });
    }
    if (url.pathname === "/api/board/sync" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      return json({ result: await fileRun(b.device) });
    }
    if (url.pathname === "/api/board/leave" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      return json({ ok: await board().leave(b.device, isoDay()) });
    }

    // Starts the server clock for one of today's prompts and sends its text. First start wins; a repeat gets the same clock.
    // Only after the device has locked every earlier prompt. `left` is the time left in ms, so the page needs no matching clock.
    if (url.pathname === "/api/start" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.day !== "string" || typeof b.promptId !== "string" || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      const d = playing();
      if (b.day !== d.day) return json({ error: "wrong day" }, 400);
      const i = d.prompts.findIndex((p) => p.id === b.promptId);
      if (i < 0) return json({ error: "unknown prompt" }, 400);
      const now = Date.now();
      const at = await counter(d.day).begin(d.prompts[i].id, d.prompts.slice(0, i).map((p) => p.id), b.device, now);
      if (at === null) return json({ error: "finish the earlier prompts first" }, 409);
      const p = d.prompts[i];
      // `left` as of the reply, so a slow Durable Object wake is taken off the page's clock and not out of the 5 s slack.
      return json({ id: p.id, text: p.text, ...(p.plain && { plain: p.plain }), ...(p.credit && { credit: p.credit }), left: msLeft(at, Date.now()), limit: PROMPT_MS });
    }

    if (url.pathname === "/api/answer" && req.method === "POST") {
      // ponytail: no Turnstile and no rate limit, so this endpoint is an oracle for valid answers. Add Turnstile + a per-IP limit before launch.
      // Today's daily is timed by the server. Late guesses lock as misses, and guesses before /api/start are refused.
      const b = await readJson(req);
      if (!b) return json({ error: "bad request" }, 400);
      const miss = b.miss === true; // a timeout or a skip: locks the prompt at 0 points
      const inPack = b.pack !== undefined; // {pack} instead of {day}
      const wanted = inPack ? b.pack : b.day;
      if (typeof wanted !== "string" || typeof b.promptId !== "string" || typeof b.device !== "string" ||
          (!miss && (typeof b.guess !== "string" || b.guess.length > 100)) || !DEVICE_RE.test(b.device)) {
        return json({ error: "bad request" }, 400);
      }
      let key: string;
      if (inPack) {
        if (!Object.hasOwn(PACKS, wanted)) return json({ error: "no such pack" }, 404);
        // Before any match: a locked device learns nothing about what is on a pack's lists.
        if (await locked(b.device)) return json(LOCKED, 402);
        key = `pack:${wanted}`;
      } else {
        key = playing().day;
        if (wanted !== key) return json({ error: "wrong day" }, 400);
      }
      const prompt = setOf(key).prompts.find((p) => p.id === b.promptId);
      if (!prompt) return json({ error: "unknown prompt" }, 400);

      const reply = await counter(key).submit(key, prompt.id, b.device, miss ? null : b.guess as string,
        b.confirm === true, req.headers.get("CF-IPCountry") ?? "", inPack ? undefined : Date.now());
      if (reply.startRequired) return json({ error: "start the prompt first" }, 400);
      if (reply.suggest) return json({ valid: false, suggest: reply.suggest });
      if (!reply.result) {
        if (reply.logMiss && !inPack) {
          ctx.waitUntil(inbox(key).miss({ day: key, prompt: prompt.id, device: b.device, guess: b.guess as string, ip }).catch(() => {}));
        }
        return json(!miss && tooBroad(b.guess as string, prompt.answers) ? { valid: false, broad: true } : { valid: false });
      }
      const r = reply.result;
      // The 7th lock of a joined device files its run on the board, after the reply (never delays it).
      if (!inPack && r.done && !r.locked) ctx.waitUntil(fileRun(b.device).catch(() => {}));
      // Examples go out only in the reply that locks the miss: play() keeps the first lock, so this device can no longer score the prompt.
      if (r.name === null) return json({ valid: false, miss: true, points: 0, repeat: r.locked, players: r.players, ...(!r.locked && { could: couldSay(prompt.answers) }) });
      const ans = prompt.answers.find((a) => a.name === r.name)!;
      return json({
        valid: true,
        name: ans.name,
        ...lockedGrade(r.tier, r.points), // tier, ringLabel, points and, for a honeypot, honeypot: true
        blurb: ans.blurb,
        ...(ans.credit && { credit: ans.credit }),
        // A share of a handful of answers means nothing, so it stays null until MIN_COUNTED players have answered.
        share: r.total >= MIN_COUNTED ? r.count / r.total : null,
        repeat: r.locked, // true when this device had already locked the prompt: its first answer, tier and points come back
        players: r.players,
      });
    }

    if (url.pathname === "/api/reveal" && req.method === "GET") {
      const day = url.searchParams.get("day") ?? "";
      // Only finished days; also never the day /api/today is serving (the latest-file fallback can serve a past date).
      if (!over(day)) return json({ error: "day not over" }, 403);
      if (!Object.hasOwn(DAYS, day)) return json({ error: "no such day" }, 404);
      const d = DAYS[day];
      if (await locked(url.searchParams.get("device"), day)) {
        // yesterday.log's teaser: yesterday's prompt texts and player count, no answers.
        if (day !== isoDay(new Date(Date.now() - 864e5))) return json(LOCKED, 402);
        // The 0day of prompt 1 is free: a taste of what the unlock opens. The other six stay shut.
        const gem = d.prompts[0].answers.find((a) => a.tier === 5)!;
        const prompts = promptsOf(d).map((p, i) => (i ? p : { ...p, gem: gemOf(gem) }));
        return json({ ...LOCKED, day, number: d.number, players: await counter(day).players(), prompts }, 402);
      }
      const [tops, players] = await Promise.all([counter(day).tops(5), counter(day).players()]);
      return json({
        day,
        number: d.number,
        players,
        prompts: d.prompts.map((p) => {
          const g = p.answers.find((a) => a.tier === 5);
          return {
            id: p.id,
            text: p.text,
            ...(p.credit && { credit: p.credit }),
            gem: g && gemOf(g),
            top: (tops[p.id] ?? []).map((t) => {
              const a = p.answers.find((x) => x.name === t.name);
              return { name: t.name, count: t.count, share: t.count / t.total, ...(a?.honeypot && { honeypot: true }), ...(a?.credit && { credit: a.credit }) };
            }),
          };
        }),
      });
    }

    // ponytail: a throwaway device can post miss:true for the 7 prompts and then read today's whole catch (every answer, tier and the 0day);
    // its all-miss dive stays out of the curve (lockRow). With the Turnstile keys set the gate below closes that; a per-IP limit would be the next step.
    // The finished-dive screen. Today's: free, and only after this device locked all 7 prompts. Past days: unlock required.
    if (url.pathname === "/api/catch" && req.method === "GET") {
      const day = url.searchParams.get("day") ?? "";
      const device = url.searchParams.get("device") ?? "";
      if (!DEVICE_RE.test(device)) return json({ error: "bad request" }, 400);
      // A pack's catch: unlock required, and only after this device locked every prompt.
      const pack = url.searchParams.get("pack");
      if (pack !== null) {
        if (!Object.hasOwn(PACKS, pack)) return json({ error: "no such pack" }, 404);
        if (await locked(device)) return json(LOCKED, 402);
        const b = await counter(`pack:${pack}`).board(`pack:${pack}`, device, true);
        return b ? json(b) : json({ error: "finish every prompt first" }, 403);
      }
      const serving = day === playing().day;
      // Today's answer list needs a Turnstile pass first (when the gate is on). The page runs the widget on this 403 and retries.
      if (serving && gateOn(cfg.TURNSTILE_SITE_KEY, cfg.TURNSTILE_SECRET) && !(await counter(day).isVerified(device))) return json({ error: "verify" }, 403);
      if (!serving) {
        if (!over(day)) return json({ error: "day not over" }, 403);
        if (!Object.hasOwn(DAYS, day)) return json({ error: "no such day" }, 404);
        if (await locked(device, day)) return json(LOCKED, 402);
      }
      const b = await counter(day).board(day, device, serving);
      return b ? json(b) : json({ error: "finish all 7 prompts first" }, 403);
    }

    // Stripe webhook: checkout.session.completed (and async_payment_succeeded) from the $5 Payment Link, live mode only. Source for every check: docs.stripe.com/webhooks.
    if (url.pathname === "/api/stripe" && req.method === "POST") {
      const raw = await req.text();
      if (!cfg.STRIPE_WEBHOOK_SECRET) return json({ error: "webhook secret not set" }, 503);
      if (!(await verifyStripe(raw, req.headers.get("stripe-signature") ?? "", cfg.STRIPE_WEBHOOK_SECRET, Date.now() / 1000))) {
        return json({ error: "bad signature" }, 400);
      }
      let ev: { type?: string; livemode?: boolean; data?: { object?: Record<string, unknown> } };
      try {
        ev = JSON.parse(raw);
      } catch {
        return json({ error: "bad json" }, 400);
      }
      const o = ev.data?.object;
      // A signed event with no data.object is a Thin destination (it carries no object). 400 so Stripe's Event deliveries tab shows the failure.
      if (!o) {
        console.warn("stripe event without data.object: the destination must use the Snapshot payload format", ev.type);
        return json({ error: "snapshot payload required" }, 400);
      }
      // Both events the fulfilment guide names: the session completes paid, or a delayed method (bank debit) pays later.
      // ponytail: payment_status "paid" only; a 100%-off promotion code (no_payment_required) does not unlock.
      if ((ev.type === "checkout.session.completed" || ev.type === "checkout.session.async_payment_succeeded") &&
          (ev.livemode === true || cfg.STRIPE_TEST === "1") && o.payment_status === "paid" && typeof o.id === "string" && SESSION_RE.test(o.id)) {
        const kind = paidKind(o, { unlock: cfg.PAY_UNLOCK_ID, gift: cfg.PAY_GIFT_ID });
        // A gift links no device: the buyer is not unlocked, the friend redeems the code through /api/restore.
        if (kind === "gift") await ledger().grant(o.id, null);
        else if (kind === "unlock") {
          const ref = typeof o.client_reference_id === "string" && DEVICE_RE.test(o.client_reference_id) ? o.client_reference_id : null;
          await ledger().grant(o.id, ref);
        }
      }
      return json({ ok: true }); // unknown events and unpaid sessions: 200 so Stripe does not retry
    }

    // The gift page after Stripe's redirect: the buyer's own session id is the proof. {pending} while the webhook lags.
    if (url.pathname === "/api/gift" && req.method === "GET") {
      const session = url.searchParams.get("session") ?? "";
      if (!SESSION_RE.test(session)) return json({ error: "bad request" }, 400);
      const code = await ledger().giftCode(session);
      return json(code ? { code } : { pending: true });
    }

    if (url.pathname === "/api/unlock" && req.method === "GET") {
      const device = url.searchParams.get("device") ?? "";
      const session = url.searchParams.get("session");
      if (!DEVICE_RE.test(device)) return json({ error: "bad request" }, 400);
      return json(await ledger().status(device, session && SESSION_RE.test(session) ? session : null));
    }

    // ponytail: restore by code only (no email restore yet). A code works on 5 devices; the sixth replaces the oldest.
    if (url.pathname === "/api/restore" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device) || typeof b.code !== "string" || b.code.length > 40) return json({ error: "bad request" }, 400);
      const code = normCode(b.code);
      return CODE_RE.test(code) && (await ledger().restore(b.device, code)) ? json({ unlocked: true }) : json({ error: "unknown code" }, 404);
    }

    if (url.pathname === "/api/suggest" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device) || typeof b.text !== "string") return json({ error: "bad request" }, 400);
      const text = b.text.replace(/\p{Cc}/gu, " ").trim();
      if (text.length < 3 || text.length > 200) return json({ error: "3 to 200 characters" }, 400);
      const r = await feedback().suggest(b.device, isoDay(), text);
      return r === "ok" ? json({ ok: true }) : json({ error: r === "dup" ? "one idea per day" : "too many ideas today, try tomorrow" }, 429);
    }

    if (url.pathname === "/api/rate" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device) || typeof b.day !== "string" || !Number.isInteger(b.stars) || (b.stars as number) < 1 || (b.stars as number) > 5) {
        return json({ error: "bad request" }, 400);
      }
      if (!Object.hasOwn(DAYS, b.day) || !(b.day === playing().day || over(b.day))) return json({ error: "no such day" }, 404);
      return (await feedback().rate(b.device, b.day, b.stars as number)) ? json({ ok: true }) : json({ error: "too many ratings today" }, 429);
    }

    // 0-day claim: a player sends in a rejected answer from today's run, to be added to the list under their handle. Nothing already
    // scored changes. Today only: no other day's answer list is open to guesses here.
    if (url.pathname === "/api/claim" && req.method === "POST") {
      const b = await readJson(req);
      const handle = b && cleanHandle(b.handle);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device) || typeof b.day !== "string" || typeof b.prompt !== "string" ||
          typeof b.text !== "string" || b.text.length > 100 || !cleanText(b.text, TEXT_MAX)) return json({ error: "bad request" }, 400);
      if (handle === undefined) return json({ error: "handle: 1-16 letters, digits, space, _ or -" }, 400);
      const d = playing();
      if (b.day !== d.day) return json({ error: "that run is over" }, 400);
      const prompt = d.prompts.find((p) => p.id === b.prompt);
      if (!prompt) return json({ error: "unknown prompt" }, 400);
      const refused = await gate(cfg, req, b.token);
      if (refused) return refused;
      // Only a prompt this device locked as a miss.
      if (!(await counter(d.day).missed(prompt.id, b.device))) return json({ error: "only a missed prompt can be claimed" }, 403);
      // An on-list text gets the same reply as a stored claim, so the reply does not say what is on the list.
      if (matchAnswer(b.text, prompt.answers)) return json({ ok: true });
      const r = await inbox(d.day).claim({ day: d.day, prompt: prompt.id, device: b.device, text: cleanText(b.text, TEXT_MAX), handle, ip });
      if (r === "ok") return json({ ok: true });
      if (r === "dup") return json({ error: "already submitted for this prompt" }, 409);
      return json({ error: r === "ipcap" ? "too many submissions from your network today" : "too many submissions today" }, 429);
    }

    // bugreport.exe: a player's prompt idea, for the owner only.
    if (url.pathname === "/api/idea" && req.method === "POST") {
      const b = await readJson(req);
      if (!b || typeof b.device !== "string" || !DEVICE_RE.test(b.device)) return json({ error: "bad request" }, 400);
      const idea = parseIdea(b);
      if (typeof idea === "string") return json({ error: idea }, 400);
      const refused = await gate(cfg, req, b.token);
      if (refused) return refused;
      const r = await inbox().idea({ ...idea, day: isoDay(), device: b.device, ip });
      return r === "ok" ? json({ ok: true }) : json({ error: r === "limit" ? "that is enough for today. thanks, send more tomorrow" : "too many ideas today, try tomorrow" }, 429);
    }

    if (url.pathname === "/api/admin/ideas" && req.method === "GET") {
      const refused = await notOwner(cfg, req);
      if (refused) return refused;
      return json({ ideas: await inbox().ideas(Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER) });
    }

    // Owner-only: a day's top misses per prompt and its claims.
    if (url.pathname === "/api/admin/misses" && req.method === "GET") {
      const refused = await notOwner(cfg, req);
      if (refused) return refused;
      const day = url.searchParams.get("day") ?? "";
      if (!Object.hasOwn(DAYS, day)) return json({ error: "no such day" }, 404);
      const rows = await inbox(day).report(day, DAYS[day].prompts.map((p) => p.id));
      return json({ day, prompts: rows.map((r, i) => ({ ...r, text: DAYS[day].prompts[i].text })) });
    }

    // Owner-only: every profile on the boards, and removing one (the profile and all its rows).
    if (url.pathname === "/api/admin/board" && req.method === "GET") {
      const refused = await notOwner(cfg, req);
      if (refused) return refused;
      return json({ profiles: await board().profiles() });
    }
    if (url.pathname === "/api/admin/board/remove" && req.method === "POST") {
      const refused = await notOwner(cfg, req);
      if (refused) return refused;
      const b = await readJson(req);
      if (!b || typeof b.handle !== "string" || b.handle.length > 40) return json({ error: "bad request" }, 400);
      return (await board().removeHandle(b.handle, isoDay())) ? json({ ok: true }) : json({ error: "no such handle" }, 404);
    }

    // Owner-only usage numbers for the last `days` days (1..31, default 7), newest first, and the unlock count.
    if (url.pathname === "/api/admin/stats" && req.method === "GET") {
      const refused = await notOwner(cfg, req);
      if (refused) return refused;
      const n = Math.min(31, Math.max(1, Number(url.searchParams.get("days")) || 7));
      const days = Object.keys(DAYS).filter((k) => k <= playing().day).sort().slice(-n).reverse();
      const [u, ...rows] = await Promise.all([ledger().unlockInfo(null), ...days.map((k) => counter(k).stats())]);
      return json({ unlocks: u.unlocks, days: rows.map((r, i) => ({ day: days[i], number: DAYS[days[i]].number, ...r })) });
    }

    // Owner-only feedback read. Unset ADMIN_TOKEN: the route does not exist.
    if (url.pathname === "/api/admin" && req.method === "GET" && cfg.ADMIN_TOKEN) {
      if (!(await same(req.headers.get("authorization") ?? "", `Bearer ${cfg.ADMIN_TOKEN}`))) return json({ error: "unauthorized" }, 401);
      const s = url.searchParams.get("session");
      const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
      const [u, f] = await Promise.all([ledger().unlockInfo(s && SESSION_RE.test(s) ? s : null), feedback().feedback(before)]);
      return json({ ...u, ...f });
    }

    return url.pathname.startsWith("/api/") ? json({ error: "not found" }, 404) : env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
