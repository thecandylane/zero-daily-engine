// Pure game logic: no Worker APIs, so `node --test` imports it directly.
// BARS, shareText and the countdown live in public/pure.js (plain ES module) because the page imports them too.

export type Answer = { name: string; aliases: string[]; tier: number; blurb: string; source: string; honeypot?: boolean; credit?: string };
export type Prompt = { id: string; text: string; answers: Answer[]; credit?: string; plain?: string };
export type Day = { day: string; number: number; prompts: Prompt[]; teaser?: string };
export type Pack = { id: string; name: string; prompts: Prompt[] };

export const MIN_COUNTED = 100;
// Scoring tables live in public/pure.js (one copy, the page imports it too); re-exported here for the Worker and the tests.
export { PROMPT_MS, SLACK_MS, isLate, msLeft, BANDS, HONEY_POINTS, MAX_SCORE, POINTS, RINGS, STREAK_RANKS, bandFor, bucketOf, depthLine, per7, percentile, pointsFor, streakRank } from "../public/pure.js";
import { HONEY_POINTS, RINGS, pointsFor } from "../public/pure.js";

export function ringLabel(tier: number): string {
  return RINGS[Math.max(0, Math.min(5, tier))];
}

export type Graded = { tier: number; ringLabel: string; points: number; honeypot?: true };
const HONEYPOT: Graded = { tier: 0, ringLabel: "honeypot", points: HONEY_POINTS, honeypot: true };

/** "You could have said", shown after a miss: the 3 most common answers (lowest curated tier, then file order), never a honeypot. */
export const couldSay = (answers: Answer[]) =>
  answers.filter((a) => !a.honeypot).sort((a, b) => a.tier - b.tier).slice(0, 3).map((a) => ({ name: a.name, blurb: a.blurb }));

/** What an answer is worth at `tier`: a honeypot scores HONEY_POINTS and sits at tier 0, whatever tier it would have had. */
export function grade(a: { honeypot?: boolean } | undefined, tier: number): Graded {
  return a?.honeypot ? { ...HONEYPOT } : { tier, ringLabel: ringLabel(tier), points: pointsFor(tier) };
}

/** A locked result as it was scored. Read from the stored points, so a later edit of the day file never changes it. */
export function lockedGrade(tier: number, points: number): Graded {
  return points === HONEY_POINTS ? { ...HONEYPOT } : { tier, ringLabel: ringLabel(tier), points };
}

/** Lowercase, strip accents, drop everything that is not a letter or digit. */
export function normalise(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Typos allowed for a normalised string of this length: 1 for 5+, 2 for 9+. */
export function maxTypos(len: number): number {
  return len >= 9 ? 2 : len >= 5 ? 1 : 0;
}

const digitsOf = (x: string) => x.replace(/[^\p{N}]/gu, "");
/** Words of a raw string, normalised, empties dropped. */
const wordsOf = (s: string) => s.split(/[^\p{L}\p{N}]+/u).map(normalise).filter(Boolean);
/** Levenshtein where one swap of two adjacent letters counts 1 (optimal string alignment). */
function osa(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** A sibling can explain the text even when its full form is too far away to be suggested. */
function resemblesSibling(guess: string, form: string, words: string[]): boolean {
  for (let i = words.length - 1, tail = ""; i >= 0; i--) {
    tail = words[i] + tail;
    if (tail.length > guess.length && tail.startsWith(guess)) return true;
  }

  // An omitted character (including a digit) or one neighbouring swap of the full form.
  if (form[0] === guess[0] && (form.length === guess.length || form.length === guess.length + 1)) {
    let i = 1;
    while (i < guess.length && form[i] === guess[i]) i++;
    if (form.length > guess.length && form.slice(i + 1) === guess.slice(i)) return true;
    if (i + 1 < guess.length && form.length === guess.length &&
        form[i] === guess[i + 1] && form[i + 1] === guess[i] && form.slice(i + 2) === guess.slice(i + 2)) return true;
  }

  // A complete multi-word form with the last letter of one word omitted.
  if (words.length < 2 || form.length !== guess.length + 1) return false;
  let end = 0;
  return words.some((word) => {
    end += word.length;
    return word.length >= 4 && form.slice(0, end - 1) === guess.slice(0, end - 1) &&
      form.slice(end) === guess.slice(end - 1);
  });
}

export type Match = { answer: Answer; exact: boolean };

/**
 * Exact (name or alias) first: `exact: true`. Otherwise a correction (`exact: false`), which the server only locks after a confirm:
 *  1. the closest whole-string match within maxTypos (a tie between two different answers is a miss);
 *  2. else, for a guess of 4+ chars, the one answer it is a prefix of (the whole form, or from any word start), with 1 typo at 5+
 *     chars; a 4-char guess may also be a form of 5 chars with one letter missing; a multi-word guess may have a typo in
 *     each word (4+ letter words: 1, 9+: 2, at most 2 in all, first letters right). Two answers matching is a miss.
 * A different number or first letter never matches. A guess of 1-3 chars matches only exactly.
 */
export function matchGuess(guess: string, answers: Answer[]): Match | null {
  const g = normalise(guess);
  if (!g) return null;
  const forms = answers.flatMap((a) => [a.name, ...a.aliases].map((s) => ({ a, n: normalise(s), w: wordsOf(s) })));
  const exact = forms.find((f) => f.n === g);
  if (exact) return { answer: exact.a, exact: true };
  const gd = digitsOf(g);
  if (g.length < 4) {
    // 3 chars: one slip that uses only the answer's own letters (xxs, xsx -> XSS), first letter right, one answer only.
    // A new letter is a different acronym, so SSH and SSL stay apart.
    if (g.length !== 3) return null;
    const letters = (x: string) => [...new Set(x)].sort().join("");
    const sw = forms.filter((f) => f.n.length === 3 && f.n[0] === g[0] && letters(f.n) === letters(g) && osa(g, f.n) === 1);
    return new Set(sw.map((f) => f.a)).size === 1 ? { answer: sw[0].a, exact: false } : null;
  }
  const correction = (answer: Answer): Match | null =>
    forms.some((f) => f.a !== answer && resemblesSibling(g, f.n, f.w)) ? null : { answer, exact: false };
  let best: Answer | null = null;
  let bestD = Infinity;
  let tie = false;
  for (const f of forms) {
    // A different number is a different answer (CVE-2016-2119, 23 ssh, APT22), and a wrong first letter
    // is a different word (brown/DROWN, patch/watch), not a typo.
    if (f.n[0] !== g[0] || digitsOf(f.n) !== gd) continue;
    // The shorter side sets the allowance, so a long guess can't fuzz into a short answer.
    const allowance = maxTypos(Math.min(g.length, f.n.length));
    if (Math.abs(g.length - f.n.length) > allowance || allowance === 0) continue;
    const d = osa(g, f.n); // a swap of two neighbouring letters is one typo
    if (d > allowance) continue;
    if (d < bestD) { best = f.a; bestD = d; tie = false; } else if (d === bestD && f.a !== best) tie = true;
  }
  if (best) return tie ? null : correction(best);

  const gw = wordsOf(guess);
  // answer -> did some form match with its number agreeing. A form that matches only by dropping its number still blocks (BLAKE vs BLAKE2).
  const hits = new Map<Answer, boolean>();
  const hit = (a: Answer, strict: boolean) => hits.set(a, strict || hits.get(a) === true);
  for (const f of forms) {
    const fd = digitsOf(f.n);
    // Prefix of the form or of the tail from any word start, 1 typo allowed at 5+ chars.
    for (let i = 0; i < f.w.length; i++) {
      const tail = f.w.slice(i).join("");
      if (tail[0] !== g[0]) continue;
      const strict = fd === gd; // a number left out or changed is a different answer (sftp vs 115 sftp)
      if (tail.length > g.length && tail.startsWith(g)) hit(f.a, strict);
      else if (g.length >= 5) {
        for (let k = g.length - 1; k <= g.length + 1; k++) {
          if (k < tail.length && levenshtein(g, tail.slice(0, k)) <= 1) hit(f.a, strict);
        }
      }
    }
    // 4 chars, one letter short of a 5-char form (deletion only).
    if (g.length === 4 && f.n.length === 5 && f.n[0] === g[0] && fd === gd && levenshtein(g, f.n) === 1) hit(f.a, true);
    // Multi-word: each word within its own allowance.
    if (gw.length > 1 && gw.length === f.w.length && fd === gd) {
      let sum = 0;
      const ok = gw.every((w, i) => {
        const t = f.w[i];
        if (w[0] !== t[0] || digitsOf(w) !== digitsOf(t)) return false;
        const d = osa(w, t);
        sum += d;
        return d <= (Math.min(w.length, t.length) >= 9 ? 2 : Math.min(w.length, t.length) >= 4 ? 1 : 0);
      });
      if (ok && sum <= 2) hit(f.a, true);
    }
  }
  const [only] = hits;
  return hits.size === 1 && only[1] ? correction(only[0]) : null;
}

/** A guess that is a whole word of 2+ different answers (stealer, worm, ransomware): too broad, the player should name one. */
export function tooBroad(guess: string, answers: Answer[]): boolean {
  const g = normalise(guess);
  if (g.length < 4) return false;
  return answers.filter((a) => [a.name, ...a.aliases].some((s) => wordsOf(s).includes(g))).length >= 2;
}

/** The answer a guess lands on, exact or corrected. For callers with no confirm step (the LAN party, claims). */
export const matchAnswer = (guess: string, answers: Answer[]): Answer | null => matchGuess(guess, answers)?.answer ?? null;

/**
 * Tier for a valid answer. The curated gem (prior 5) is always 5. Below MIN_COUNTED answers the
 * deeper of the curated prior and the share tier wins, so a few early players never demote a rare
 * answer; from MIN_COUNTED on, the day's share decides.
 */
export function tierFor(share: number, total: number, prior: number): number {
  if (prior >= 5) return 5;
  const byShare = share > 0.2 ? 0 : share > 0.08 ? 1 : share > 0.03 ? 2 : share > 0.01 ? 3 : 4;
  return total < MIN_COUNTED ? Math.max(prior, byShare) : byShare;
}

/**
 * Practice tier for a finished day: the curated gem is always 5; with MIN_COUNTED or more counted answers
 * the day's final share decides; otherwise the curated prior stands (a thin count never moves it).
 */
export function practiceTier(count: number, total: number, prior: number): number {
  if (prior >= 5) return 5;
  return total >= MIN_COUNTED ? tierFor(count / total, total, prior) : prior;
}

/** Restore codes: 10 characters, no I L O 0 1 (31 symbols). */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{10}$/;
export function newCode(): string {
  let s = "";
  while (s.length < 10) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 248 && s.length < 10) s += CODE_ALPHABET[b % 31]; // 248 = 31 * 8: no modulo bias
  }
  return s;
}
/** What a player typed into the restore box: case, spaces and dashes do not matter. */
export const normCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** A device id as it may travel in Stripe's client_reference_id (letters, digits, dash, underscore; Stripe allows 200, we allow 64). */
export const DEVICE_RE = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Stripe-Signature check (https://docs.stripe.com/webhooks, "Verify webhook signatures manually"): the header is
 * "t=<unix>,v1=<hex>[,v1=<hex>...]"; each v1 is HMAC-SHA256(secret, "<t>.<raw body>"). Any one v1 may match (secret rolling),
 * other schemes (v0) are ignored, and the timestamp must be within `tolerance` seconds of now. crypto.subtle.verify compares in constant time.
 */
export async function verifyStripe(payload: string, header: string, secret: string, nowSec: number, tolerance = 300): Promise<boolean> {
  let t = NaN;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t" && Number.isNaN(t)) t = Number(v);
    else if (k === "v1") sigs.push(v);
  }
  if (!Number.isFinite(t) || !secret || Math.abs(nowSec - t) > tolerance) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const msg = enc.encode(`${t}.${payload}`);
  for (const hex of sigs) {
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) continue;
    const bytes = Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16));
    if (await crypto.subtle.verify("HMAC", key, bytes, msg)) return true;
  }
  return false;
}

/** The Turnstile gate is on only when both the public site key and the secret are set; otherwise everything works as before. */
export function gateOn(siteKey?: string, secret?: string): boolean {
  return !!siteKey && !!secret;
}

/** A widget token: non-empty and at most 2048 chars (Cloudflare's limit). */
export const TOKEN_OK = (t: unknown): t is string => typeof t === "string" && t.length > 0 && t.length <= 2048;

/** JSON body for POST https://challenges.cloudflare.com/turnstile/v0/siteverify (docs: developers.cloudflare.com/turnstile/get-started/server-side-validation/). */
export function siteverifyBody(secret: string, token: string, ip?: string | null): string {
  return JSON.stringify({ secret, response: token, ...(ip && { remoteip: ip }) });
}

/** Which product a paid checkout session is for: "unlock" (the device is linked), "gift" (no device: the buyer is not unlocked) or null.
 *  An unset PAY_UNLOCK_ID accepts any link as an unlock, as before; the gift needs its own id set and matched. */
export function paidKind(o: { payment_link?: unknown }, ids: { unlock?: string; gift?: string }): "unlock" | "gift" | null {
  if (ids.gift && o.payment_link === ids.gift) return "gift";
  return !ids.unlock || o.payment_link === ids.unlock ? "unlock" : null;
}

/** A public link var as /api/config shows it: https only, else null. */
export const httpsOnly = (v?: string): string | null => (v?.startsWith("https://") ? v : null);
