import type { Match } from "./logic";
import type { Exec } from "./inbox-logic";

export const SUGGESTION_SCHEMA = `
  CREATE TABLE IF NOT EXISTS suggestions(
    scope TEXT, prompt TEXT, device TEXT, guess TEXT, answer TEXT,
    PRIMARY KEY(scope, prompt, device)
  );
`;

/** One pending correction per device and prompt. A stale confirm never becomes a fresh guess. */
export function resolveSuggestion(exec: Exec, scope: string, prompt: string, device: string,
  guess: string | null, confirm: boolean, match: Match | null) {
  const key = [scope, prompt, device] as const;
  if (confirm) {
    const row = exec("DELETE FROM suggestions WHERE scope=? AND prompt=? AND device=? AND guess=? RETURNING answer", ...key, guess)[0];
    return row ? { answer: row.answer as string } : {};
  }
  if (guess !== null && match && !match.exact) {
    const answer = match.answer.name;
    exec("INSERT INTO suggestions VALUES (?,?,?,?,?) ON CONFLICT(scope,prompt,device) DO UPDATE SET guess=excluded.guess, answer=excluded.answer",
      ...key, guess, answer);
    return { suggest: answer };
  }
  exec("DELETE FROM suggestions WHERE scope=? AND prompt=? AND device=?", ...key);
  return match ? { answer: match.answer.name } : {};
}
