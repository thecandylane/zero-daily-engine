// sus.exe: the labels and tells stay here; the page only gets the messages.
export type SusItem = { id: string; kind: string; from: string; subject?: string; body: string; url?: string; label: "phish" | "legit"; tells: string[] };

/** The messages a player may see: no label, no tells. */
export const susPublic = (items: SusItem[]) => items.map(({ label, tells, ...rest }) => rest);

/** Grade one call; null for an unknown id or a call that is not phish/legit. */
export function susGrade(items: SusItem[], id: unknown, call: unknown) {
  const it = items.find((i) => i.id === id);
  if (!it || (call !== "phish" && call !== "legit")) return null;
  return { correct: call === it.label, label: it.label, tells: it.tells };
}
