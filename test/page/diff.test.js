import assert from "node:assert/strict";
import { test } from "node:test";
import { findChanges, markWords, pairLines } from "../../page/diff.js";
import { makeRandom } from "../helpers.js";

const random = makeRandom(5);
const randomLines = (kinds) =>
  Array.from({ length: random(14) }, () => ["", "== x", "a", "b", "c", "d"][random(kinds)]);

// Makes the new list from the old one and the changes, and fails if something that they call equal is not.
function apply(before, after, changes) {
  const result = [];
  let at = 0;
  for (const { from, to, newFrom, newTo } of [
    ...changes,
    { from: before.length, to: before.length, newFrom: after.length, newTo: after.length },
  ]) {
    while (at < from) result.push(before[at++]);
    assert.equal(result.length, newFrom);
    result.push(...after.slice(newFrom, newTo));
    at = to;
  }
  return result;
}

function longestCommon(a, b) {
  const best = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--)
      best[i][j] = a[i] === b[j] ? 1 + best[i + 1][j + 1] : Math.max(best[i + 1][j], best[i][j + 1]);
  }
  return best[0][0];
}

test("finds the fewest changes, and a right answer when there are too many", () => {
  for (let round = 0; round < 5000; round++) {
    const kinds = 1 + random(6);
    const [before, after] = [randomLines(kinds), randomLines(kinds)];
    const changes = findChanges(before, after);
    assert.deepEqual(apply(before, after, changes), after);
    const total = changes.reduce((sum, { from, to, newFrom, newTo }) => sum + to - from + newTo - newFrom, 0);
    assert.equal(total, before.length + after.length - 2 * longestCommon(before, after));
    assert.deepEqual(apply(before, after, findChanges(before, after, 1)), after);
  }
});

test("starts a new part at its title", () => {
  const before = ["== Slide: A", "text", "", "== Slide: C", "text"];
  const after = ["== Slide: A", "text", "", "== Slide: B", "text", "", "== Slide: C", "text"];
  assert.deepEqual(findChanges(before, after), [{ from: 3, to: 3, newFrom: 3, newTo: 6 }]);
});

test("copes with large files that have little in common", () => {
  const lines = (count, kinds) => Array.from({ length: count }, () => `line ${random(kinds)}`);
  const start = performance.now();
  for (const kinds of [300, 50_000, 1e9]) {
    const [before, after] = [lines(50_000, kinds), lines(50_000, kinds)];
    assert.equal(apply(before, after, findChanges(before, after)).length, after.length);
  }
  assert.ok(performance.now() - start < 10_000);
});

test("puts each line next to the one that it became", () => {
  const before = ["Rent: 1200 euros a month", "Water: 40 euros a month", "Something that is gone"];
  const after = ["A new line at the start", "Rent: 1300 euros a month", "Water: 40 euros each month"];
  assert.deepEqual(pairLines(before, after), [
    [undefined, 0],
    [0, 1],
    [1, 2],
    [2, undefined],
  ]);
  assert.deepEqual(pairLines(["a"], ["b"]), [[0, 0]]);
  assert.equal(pairLines(Array(300).fill("a"), Array(300).fill("a")).length, 600);
});

test("marks the words that changed", () => {
  const show = (pieces) => pieces.map(([text, isChanged]) => (isChanged ? `[${text}]` : text)).join("");
  const marked = (before, after) => markWords(before, after).map(show);
  assert.deepEqual(marked("Pay within 30 days, please.", "Pay within 14 days, please."), [
    "Pay within [30] days, please.",
    "Pay within [14] days, please.",
  ]);
  assert.deepEqual(marked("on 2024-01-31 at 1,200.50", "on 2024-02-29 at 1,200.50"), [
    "on [2024-01-31] at 1,200.50",
    "on [2024-02-29] at 1,200.50",
  ]);
  assert.deepEqual(marked("the red big car stays here", "the blue small car stays here"), [
    "the [red big] car stays here",
    "the [blue small] car stays here",
  ]);
  assert.deepEqual(marked("支付期限为三十天", "支付期限为十四天"), ["支付期限为[三]十天", "支付期限为十[四]天"]);
  // With so little in common, marks would only be noise.
  assert.deepEqual(marked("one two three four five", "six seven eight nine one"), [
    "one two three four five",
    "six seven eight nine one",
  ]);
});
