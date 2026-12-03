// Exploitle: the answers, lessons and fix checks stay here on the Worker. The page gets the machine, the questions and the hints.
import { apply, boot, fileMode, trialFor, trialWeek } from "../public/box-logic.js";

type Entry = { content?: string; mode?: string; owner?: string; dir?: boolean };
type Machine = { host: string; files: Record<string, Entry>; procs: { pid: number }[]; [k: string]: unknown };
export type Check =
  | { type: "gone-proc"; pid: number }
  | { type: "gone-file"; path: string }
  | { type: "quarantined"; path: string; to: string }
  | { type: "mode"; path: string; deny: string; need: string; owner: string };
export type Objective = {
  id: string; level: "easy" | "medium" | "hard"; points: number; title: string; ask: string; hints: string[]; lesson: string;
  /** Typed: any one of these strings, or every item of one `parts` list in any order. Multiple choice has `choices` and `parts`. */
  answer?: string[]; parts?: string[][]; choices?: Record<string, string>;
  /** Fixed on the machine instead of typed. */
  check?: { all: Check[] };
  solve?: string[]; hashOf?: string;
};
export type Trial = { n: number; title: string; intro: string; keep: { pids: number[]; files: string[] }; machine: Machine; objectives: Objective[] };

export const MAX_ACTIONS = 200;

/** The Exploitle board's books for one device, week and trial (src/board.ts). Built per request, and only for a device that joined. */
export type BoxRec = {
  start(): Promise<unknown>;
  hint(objective: string, k: number): Promise<unknown>;
  solve(ids: string[]): Promise<{ total: number; solved: number; minutes: number; bonus: number } | null>;
};
/** Makes the books for the week's own trial; asked only when the trial played is the one this week ranks (never a past week's). */
export type MakeRec = (week: number, trial: Trial) => BoxRec | null;

/** What the page may see. An allowlist: a new private field stays private. The hints are not here: the page asks for them one at a time. */
export const publicTrial = (t: Trial) => ({
  n: t.n, title: t.title, intro: t.intro, machine: t.machine,
  objectives: t.objectives.map((o) => ({
    id: o.id, level: o.level, points: o.points, title: o.title, ask: o.ask, hintCount: o.hints.length,
    // shortcut: an Exploitle tab opened before hints moved to the server reads o.hints.length; empty keeps it working (no hint button). Drop a week after deploy.
    hints: [],
    kind: o.check ? "fix" : o.choices ? "choice" : "type", ...(o.choices && { choices: o.choices }),
  })),
});

const clean = (s: string) => s.trim().toLowerCase().replace(/^["'`]+|["'`.]+$/g, "").replace(/^https?:\/\//, "").replace(/(.)\/+$/, "$1");
const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join(" ") === [...b].sort().join(" ");

/** True when `text` answers a typed or multiple-choice objective. */
export function answers(o: Objective, text: string): boolean {
  const t = clean(text);
  if (o.choices) {
    const picked = [...new Set(t.replace(/\band\b|[^a-z]/g, ""))];
    return !!o.parts?.some((p) => same(picked, p));
  }
  // also the bare host of a mail address or link: "helpdesk@x.example", "https://x.example/login"
  const host = t.replace(/^[^@\s/]+@/, "").replace(/(?<=\w)\/.*$/, "");
  if (o.answer?.some((a) => clean(a) === t || clean(a) === host)) return true;
  const words = t.split(/[\s,;@]+/).filter((w) => w && w !== "from" && w !== "and").map(clean);
  return !!o.parts?.some((p) => same(words, p));
}

/**
 * Replay the page's changes on a fresh machine and see which fixes hold: {solved (objective ids), notes (why not)}.
 * Null when the list is not a list of changes that can happen.
 */
export function checkState(t: Trial, actions: unknown): { solved: string[]; notes: string[] } | null {
  if (!Array.isArray(actions) || actions.length > MAX_ACTIONS) return null;
  const s = boot(t.machine);
  for (const a of actions) if (apply(s, a)) return null;
  const files = s.files as Record<string, Entry>, base = t.machine.files;
  const running = (pid: number) => (s.procs as { pid: number }[]).some((p) => p.pid === pid);
  const broken = [
    ...t.keep.pids.filter((p) => !running(p)).map((p) => `process ${p}`),
    ...t.keep.files.filter((f) => files[f]?.content !== base[f]?.content),
  ];
  if (broken.length) return { solved: [], notes: [`Collateral damage: the office needs ${broken.join(", ")}. Type reset and try again.`] };
  const notes: string[] = [];
  const holds = (c: Check): boolean => {
    if (c.type === "gone-proc") return !running(c.pid);
    if (c.type === "mode") {
      const e = files[c.path];
      return !!e && !(fileMode(e) & parseInt(c.deny, 8)) && (fileMode(e) & parseInt(c.need, 8)) === parseInt(c.need, 8) && (e.owner ?? "root") === c.owner;
    }
    if (files[c.path]) return false;
    const copies = Object.keys(files).filter((k) => files[k].content === base[c.path].content);
    if (c.type === "quarantined") {
      if (copies.some((k) => k.startsWith(c.to))) return true;
      if (!copies.length) notes.push(`${c.path} was deleted, so the evidence is lost. Type reset and move it instead.`);
      return false;
    }
    // Removed means gone or parked with the evidence: a schedule or key renamed elsewhere under /etc, /home or a crontab folder still counts as there.
    return !copies.some((k) => k.startsWith("/etc/") || k.startsWith("/home/") || k.startsWith("/var/spool/cron/"));
  };
  // map before every: each check runs, so each can leave its note
  const solved = t.objectives.filter((o) => o.check && o.check.all.map(holds).every(Boolean)).map((o) => o.id);
  return { solved, notes };
}

type Reply = { status: number; body: unknown };
const reply = (body: unknown, status = 200): Reply => ({ status, body });

/** Which trial `n` (null = this week's) may be served: the trial, or the reply that refuses it. `locked` is asked only for past trials. */
async function pick(trials: Record<number, Trial>, now: number, n: number | null, locked: () => Promise<boolean>) {
  const info = trialFor(trialWeek(now), Object.keys(trials).map(Number));
  const want = n ?? info.current;
  if (want !== info.current) {
    if (!info.past.includes(want)) return { info, refused: reply({ error: "no such trial" }, 404) };
    if (await locked()) return { info, refused: reply({ error: "unlock required" }, 402) };
  }
  return trials[want] ? { info, trial: trials[want] } : { info, refused: reply({ error: "no such trial" }, 404) };
}

/** GET /api/trial[?n=]. */
export async function trialGet(trials: Record<number, Trial>, now: number, n: string | null, locked: () => Promise<boolean>): Promise<Reply> {
  if (n !== null && !/^\d{1,4}$/.test(n)) return reply({ error: "bad request" }, 400);
  const p = await pick(trials, now, n === null ? null : Number(n), locked);
  return p.trial ? reply({ ...p.info, trial: publicTrial(p.trial) }) : p.refused!;
}

/** The books for this request, when the trial played is the one this week ranks. */
const books = (p: { info: { week: number; current: number }; trial?: Trial }, mk?: MakeRec) => (p.trial && p.info.current === p.trial.n ? mk?.(p.info.week, p.trial) ?? null : null);

/** POST /api/trial/start: {trial}. The first action of the week's trial, for the board's clock. Safe to repeat. */
export async function trialStart(trials: Record<number, Trial>, now: number, b: Record<string, unknown>, locked: () => Promise<boolean>, mk?: MakeRec): Promise<Reply> {
  if (!Number.isInteger(b.trial)) return reply({ error: "bad request" }, 400);
  const p = await pick(trials, now, b.trial as number, locked);
  if (!p.trial) return p.refused!;
  await books(p, mk)?.start();
  return reply({ ok: true });
}

/** POST /api/trial/hint: {trial, objective, k}. Hint k (1-based) of an objective; the server notes that k hints are used. */
export async function trialHint(trials: Record<number, Trial>, now: number, b: Record<string, unknown>, locked: () => Promise<boolean>, mk?: MakeRec): Promise<Reply> {
  if (!Number.isInteger(b.trial) || typeof b.objective !== "string" || !Number.isInteger(b.k)) return reply({ error: "bad request" }, 400);
  const p = await pick(trials, now, b.trial as number, locked);
  if (!p.trial) return p.refused!;
  const o = p.trial.objectives.find((x) => x.id === b.objective);
  if (!o) return reply({ error: "unknown objective" }, 400);
  const k = b.k as number;
  if (k < 1 || k > o.hints.length) return reply({ error: "no such hint" }, 400);
  await books(p, mk)?.hint(o.id, k);
  return reply({ hint: o.hints[k - 1] });
}

/** POST /api/trial/answer: {trial, objective, answer} for a typed answer, or {trial, actions} to have the fixes checked.
 *  A reply to a joined device also carries `score`: the board's score for the week, which the page shows. */
export async function trialPost(trials: Record<number, Trial>, now: number, b: Record<string, unknown>, locked: () => Promise<boolean>, mk?: MakeRec): Promise<Reply> {
  const fix = b.actions !== undefined;
  if (!Number.isInteger(b.trial) || (!fix && (typeof b.objective !== "string" || typeof b.answer !== "string" || b.answer.length > 100))) return reply({ error: "bad request" }, 400);
  const p = await pick(trials, now, b.trial as number, locked);
  if (!p.trial) return p.refused!;
  const lessonOf = (id: string) => p.trial!.objectives.find((o) => o.id === id)!.lesson;
  if (fix) {
    const r = checkState(p.trial, b.actions);
    if (!r) return reply({ error: "bad request" }, 400);
    const score = await books(p, mk)?.solve(r.solved);
    return reply({ solved: r.solved.map((id) => ({ id, lesson: lessonOf(id) })), notes: r.notes, ...(score && { score }) });
  }
  const o = p.trial.objectives.find((x) => x.id === b.objective);
  if (!o || o.check) return reply({ error: "unknown objective" }, 400);
  if (!answers(o, b.answer as string)) return reply({ correct: false });
  const score = await books(p, mk)?.solve([o.id]);
  return reply({ correct: true, lesson: o.lesson, ...(score && { score }) });
}
