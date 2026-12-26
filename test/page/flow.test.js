import assert from "node:assert/strict";
import { test } from "node:test";
import { Comparison } from "../../page/comparison.js";
import { makeRandom } from "../helpers.js";

const compare = (before, after, id = "pdf") =>
  new Comparison(...[before, after].map((lines, index) => ({ id: index === 0 ? "pdf" : id, lines, parts: new Map() })));
const rows = (comparison) => comparison.next(100_000).rows;
const show = (comparison) =>
  rows(comparison)
    .filter(({ kind }) => kind === "removed" || kind === "added")
    .map(
      ({ kind, pieces }) =>
        `${kind === "added" ? "+" : "-"} ${pieces.map(([text, isChanged]) => (isChanged ? `<${text}>` : text)).join("")}`,
    );

test("only shows the lines where a word changed, wherever the lines and pages end", () => {
  const before = [
    "== Page",
    "The client pays each invoice within",
    "30 days by bank transfer. A late pay-",
    "ment has no cost.",
    "Page 1 of 2",
    "[link] https://example.com",
    "",
    "== Page",
    "Either party can end this.",
    "Page 2 of 2",
  ];
  const after = [
    "== Page",
    "The client",
    "pays each invoice within 14 days by bank",
    "transfer. A late payment has",
    "Page 1 of 3",
    "",
    "== Page",
    "no cost.",
    "Page 2 of 3",
    "[link] https://example.com",
    "",
    "== Page",
    "Either party can",
    "end this.",
    "Page 3 of 3",
  ];
  const comparison = compare(before, after);
  assert.deepEqual(comparison.summary(), { changed: 1, added: 0, removed: 0, moved: 0, sections: [["== Page 1", 1]] });
  assert.deepEqual(show(comparison), [
    "- <30> days by bank transfer. A late pay-",
    "+ pays each invoice within <14> days by bank",
  ]);
});

test("says when the text at the edge of every page changed, once", () => {
  const pages = (year, count) =>
    Array.from({ length: count }, (_, index) => [
      "== Page",
      `Text of page number ${"abcdefgh"[index]}`,
      `Report ${year}, page ${index + 5}`,
      "",
    ]).flat();
  assert.deepEqual(show(compare(pages(2024, 6), pages(2025, 6))), [
    "- Report <2024>, page 5",
    "+ Report <2025>, page 5",
  ]);
  assert.deepEqual(show(compare(pages(2024, 6), pages(2024, 6))), []);
});

test("keeps a hyphen that is part of a word", () => {
  const whole = ["== Page", "A self-employed person re-signed"];
  assert.deepEqual(show(compare(["== Page", "A self-", "employed person re-signed"], whole)), []);
  assert.deepEqual(show(compare(["== Page", "A self-employed person resigned"], whole)), [
    "- A self-employed person <resigned>",
    "+ A self-employed person <re-signed>",
  ]);
});

test("compares a PDF with the document that it comes from", () => {
  const word = [
    "# Terms",
    "The client pays each invoice within 14 days by bank transfer.",
    "- One more thing",
    "",
    "== Formats",
    '"14 days": bold',
    "",
    "== Styles",
    "Normal: font Arial",
  ];
  assert.deepEqual(
    show(
      compare(
        ["== Page", "Terms", "The client pays each invoice within", "30 days by bank transfer.", "• One more thing"],
        word,
        "word",
      ),
    ),
    ["- <30> days by bank transfer.", "+ The client pays each invoice within <14> days by bank transfer."],
  );
  const slides = [
    "== Slide 1: Terms",
    "The client pays",
    "",
    "== Formats of the slide 1: Terms",
    '"client": italic',
    "",
    "== Slide 2",
    "One more thing",
  ];
  assert.deepEqual(
    show(compare(["== Page", "The client pays", "", "== Page", "One more thing"], slides, "powerpoint")).filter(
      (line) => line.includes("italic"),
    ),
    [],
  );
});

test("finds the words that changed in random texts with other line and page ends", () => {
  const random = makeRandom(11);
  const COMMON = ["the", "of", "client", "and", "pays", "a", "service", "in", "is", "to", "company", "each"];
  const write = (words) => {
    const lines = ["== Page"];
    let page = 1;
    let line = [];
    for (const word of words) {
      line.push(word);
      if (line.length < 5 + random(8)) continue;
      lines.push(line.join(" "));
      line = [];
      if (random(12) === 0) lines.push(`Page ${page++}`, "", "== Page");
    }
    return [...lines, line.join(" "), `Page ${page}`];
  };
  for (let round = 0; round < 200; round++) {
    const words = Array.from({ length: 100 + random(500) }, () =>
      random(3) === 0 ? `word${random(5000)}` : COMMON[random(COMMON.length)],
    );
    const next = [...words];
    const expected = [];
    for (let at = 10 + random(20); at < words.length; at += 12 + random(60)) expected.push((next[at] = `new${at}x`));
    const [before, after] = [write(words), write(next)];
    const comparison = compare(before, after);
    const all = rows(compare(before, after));
    const marked = all.flatMap(({ kind, pieces }) =>
      kind !== "added"
        ? []
        : pieces.every(([, isChanged]) => !isChanged)
          ? [pieces[0][0]]
          : pieces.filter(([, isChanged]) => isChanged).map(([text]) => text),
    );
    // A line can be new as a whole and then it has no marks.
    for (const word of expected)
      assert.ok(
        marked.some((text) => text.split(" ").includes(word)),
        word,
      );
    assert.ok(
      marked.length <= expected.length * 1.2 + 3,
      `${marked.length} of ${expected.length}\n${show(comparison).join("\n")}`,
    );
    // Every line of the new text comes once and in order.
    const shown = [];
    for (const { kind, from, count, isRepeated, pieces } of all) {
      if (kind === "gap")
        shown.push(...comparison.equalRows(from, count).map((row) => row.pieces.map(([text]) => text).join("")));
      else if (kind !== "removed" && !isRepeated) shown.push(pieces.map(([text]) => text).join(""));
    }
    assert.deepEqual(
      shown.map((text) => text.replace(/^(== Page) \d+$/, "$1")),
      after,
    );
  }
});
