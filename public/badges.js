// Board badges: the ids, names, rules and pixel art. One copy, shared by the page and the Worker (src/board-logic.ts awards them).
// A badge is earned from what the Board recorded after the player joined, and kept until the profile leaves.

export const STREAK_BADGE_DAYS = [7, 30]; // rooted, and its second tier

export const BADGES = [
  { id: "rooted", name: "rooted", rule: "Finish a daily run on 7 UTC days in a row. A 30-day streak makes it gold.", levels: 2 },
  { id: "ring3", name: "ring -3", rule: "Land an answer at the deepest ring, a 0day, in a run recorded here.", levels: 1 },
  { id: "clean", name: "clean dump", rule: "Finish a daily run with no missed prompt.", levels: 1 },
  { id: "club700", name: "700 club", rule: "Score a perfect 700 in a daily run.", levels: 1 },
  { id: "box", name: "box solved", rule: "Solve every objective of a week's Exploitle trial.", levels: 1 },
];

export const badgeOf = (id) => BADGES.find((b) => b.id === id);

// 7x7 pixel art in the house palette (see PAL in app.js); "." is empty. Level 2 of rooted swaps its colour.
const ART = {
  rooted: ["...r...", "..rrr..", ".rrrrr.", "...r...", "...r...", "..rrr..", ".r...r."],
  ring3: ["..ccc..", ".c...c.", "c.mmm.c", "c.mkm.c", "c.mmm.c", ".c...c.", "..ccc.."],
  clean: [".wwwww.", "wgggggw", "wgwwwgw", "wgwwwgw", "wgwwwgw", "wgggggw", ".wwwww."],
  club700: ["..yyy..", ".yyyyy.", "yyywyyy", "yywwwyy", "yyywyyy", ".yyyyy.", "..yyy.."],
  box: ["bbbbbbb", "b.....b", "b.ggg.b", "b.g...b", "b.ggg.b", "b.....b", "bbbbbbb"],
};
const PAL = { r: "#ff5555", c: "#55ffff", m: "#ff55ff", k: "#000", w: "#fff", g: "#55ff55", y: "#ffff55", b: "#5555ff" };
const GOLD = { r: "#ffff55" }; // the 30-day rooted badge

/** An inline SVG string for a badge at `size` px, or "" for an id that is not a badge. Static markup from the table above only. */
export function badgeSvg(id, level = 1, size = 16) {
  const rows = ART[id];
  if (!rows) return "";
  const pal = id === "rooted" && level >= 2 ? { ...PAL, ...GOLD } : PAL;
  let r = "";
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c !== ".") r += `<rect x="${x}" y="${y}" width="1" height="1" fill="${pal[c]}"/>`; }));
  return `<svg viewBox="0 0 7 7" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${r}</svg>`;
}

/** The badges a finished daily run earns, given the run and the streak it ended: [{id, level}]. */
export function runBadges({ real, deep, misses, streak }) {
  const out = [];
  if (deep === 5) out.push({ id: "ring3", level: 1 });
  if (misses === 0) out.push({ id: "clean", level: 1 });
  if (real === 700) out.push({ id: "club700", level: 1 });
  const level = STREAK_BADGE_DAYS.filter((d) => streak >= d).length;
  if (level) out.push({ id: "rooted", level });
  return out;
}
