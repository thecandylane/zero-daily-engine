// The server clock for today's daily: when a device was shown each prompt, and whether an answer is late.
// Plain SQL over an injected `exec` (as inbox-logic.ts), so `node --test` drives it with node:sqlite.
import { isLate } from "../public/pure.js";
import type { Exec } from "./inbox-logic";

export const TIMER_SCHEMA = `
  CREATE TABLE IF NOT EXISTS starts(prompt TEXT, device TEXT, at INTEGER, PRIMARY KEY(prompt, device));
`;

const locked = (exec: Exec, prompt: string, device: string) => exec("SELECT 1 FROM lock WHERE prompt=? AND device=?", prompt, device).length > 0;

/** Starts a prompt's clock for a device; the first start wins and a repeat returns it. Null unless every earlier prompt (`before`) is locked. */
export function beginPrompt(exec: Exec, prompt: string, before: string[], device: string, now: number): number | null {
  for (const id of before) if (!locked(exec, id, device)) return null;
  exec("INSERT OR IGNORE INTO starts VALUES (?,?,?)", prompt, device, now);
  return exec("SELECT at FROM starts WHERE prompt=? AND device=?", prompt, device)[0].at as number;
}

/** Where a prompt's clock stands for a device: locked already, never started, running, or run out (clock plus slack). */
export function clockOf(exec: Exec, prompt: string, device: string, now: number): "locked" | "none" | "open" | "late" {
  if (locked(exec, prompt, device)) return "locked";
  const s = exec("SELECT at FROM starts WHERE prompt=? AND device=?", prompt, device)[0];
  return !s ? "none" : isLate(s.at as number, now) ? "late" : "open";
}

/** True when a guess now is late: the prompt is not locked and its clock plus slack has run out, or it was never started. */
export function lateNow(exec: Exec, prompt: string, device: string, now: number): boolean {
  const c = clockOf(exec, prompt, device, now);
  return c === "late" || c === "none";
}
