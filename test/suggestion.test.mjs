import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { matchGuess } from "../src/logic.ts";
import { resolveSuggestion, SUGGESTION_SCHEMA } from "../src/suggestion-logic.ts";

test("only the pending guess on this device, prompt and mode confirms the stored answer once", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(SUGGESTION_SCHEMA);
  const exec = (sql, ...args) => db.prepare(sql).all(...args);
  const answers = [
    { name: "Spaghetti", aliases: [] },
    { name: "Ramen", aliases: ["ramen noodles"] },
  ];
  const submit = (guess, confirm = false, scope = "play", prompt = "p1", device = "dev") =>
    resolveSuggestion(exec, scope, prompt, device, guess, confirm, guess && matchGuess(guess, answers));
  assert.equal(submit("spagetti", true).answer, undefined);
  assert.equal(submit("spagetti").suggest, "Spaghetti");
  assert.equal(submit("ramen noodles", true).answer, undefined);
  assert.equal(submit("spagetti", true, "practice").answer, undefined);
  assert.equal(submit("spagetti", true, "play", "p2").answer, undefined);
  assert.equal(submit("spagetti", true, "play", "p1", "other").answer, undefined);
  assert.equal(submit("spagetti", true).answer, "Spaghetti");
  assert.equal(submit("spagetti", true).answer, undefined);
  assert.equal(submit("spagetti").suggest, "Spaghetti");
  assert.equal(submit("ramn").suggest, "Ramen");
  assert.equal(submit("spagetti", true).answer, undefined);
  assert.equal(submit("ramn", true).answer, "Ramen");
  assert.equal(submit("ramen noodles").answer, "Ramen");
  assert.equal(submit("spagetti").suggest, "Spaghetti");
  assert.equal(submit("off list").suggest, undefined);
  assert.equal(submit("spagetti", true).answer, undefined);
});
