import { test } from "node:test";
import assert from "node:assert/strict";
import { countSolutions, makePuzzle, mmss, sudokuNumber, sudokuShare, wrongCells } from "../public/sudoku.js";

const valid = (g) => {
  const ok = (cells) => new Set(cells.map((i) => g[i])).size === 8;
  for (let k = 0; k < 8; k++) {
    if (!ok([...Array(8).keys()].map((c) => k * 8 + c))) return false; // row
    if (!ok([...Array(8).keys()].map((r) => r * 8 + k))) return false; // column
    const br = Math.floor(k / 2) * 2, bc = (k % 2) * 4; // box: 2 rows x 4 cols
    if (!ok([0, 1].flatMap((dr) => [0, 1, 2, 3].map((dc) => (br + dr) * 8 + bc + dc)))) return false;
  }
  return true;
};

test("same date, same puzzle; solution valid; puzzle has exactly one solution and 22-28 givens", () => {
  for (const date of ["2026-11-30", "2026-12-01", "2027-03-14"]) {
    const a = makePuzzle(date), b = makePuzzle(date);
    assert.deepEqual(a, b);
    assert.ok(valid(a.solution));
    const givens = a.puzzle.filter((v) => v >= 0).length;
    assert.ok(givens >= 22 && givens <= 28, `${date}: ${givens} givens`);
    a.puzzle.forEach((v, i) => v < 0 || assert.equal(v, a.solution[i]));
    const r = countSolutions(a.puzzle, 2);
    assert.equal(r.n, 1);
    assert.deepEqual(r.first, a.solution);
  }
  assert.notDeepEqual(makePuzzle("2026-11-30").solution, makePuzzle("2026-12-01").solution);
});

test("number, time, wrong cells, share text", () => {
  assert.equal(sudokuNumber("2026-11-29"), 1);
  assert.equal(sudokuNumber("2026-12-02"), 4);
  assert.equal(mmss(252000), "04:12");
  assert.deepEqual(wrongCells([1, -1, 3], [1, 2, 4]), [2]);
  assert.equal(sudokuShare(3, 252000, [1, 5]), "sudo ku #3 · 04:12\n▓░▓▓▓░▓▓\nhttps://zero.lookit.space");
});
