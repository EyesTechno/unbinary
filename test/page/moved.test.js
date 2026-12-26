import assert from "node:assert/strict";
import { test } from "node:test";
import { Comparison } from "../../page/comparison.js";
import { makeRandom } from "../helpers.js";

const compare = (before, after, id = "word") =>
  new Comparison(...[before, after].map((lines) => ({ id, lines, parts: new Map() })));
const SIGNS = { removed: "-", added: "+", moved: "~", arrived: "to", left: "from" };
const show = (comparison) =>
  comparison
    .next(1000)
    .rows.filter(({ kind }) => kind in SIGNS)
    .map(({ kind, count, isUp, pieces = [] }) =>
      [
        SIGNS[kind],
        count && `${count} ${isUp ? "up" : "down"}`,
        pieces.map(([text, isChanged]) => (isChanged ? `<${text}>` : text)).join(""),
      ]
        .filter(Boolean)
        .join(" "),
    );

const clause = (number, title, ...lines) => [`# ${number}. ${title}`, ...lines];
const PAY = ["The client pays within 30 days.", "Late payments have a cost of 4% a year."];
const LIABILITY = ["Each party answers for its own mistakes.", "Nobody answers for a storm or a strike."];
const SECRETS = ["Both parties keep the secrets of the other.", "This lasts for three years."];

test("shows a clause that moved as moved, with its new number", () => {
  const before = [
    ...clause(1, "Pay", ...PAY),
    ...clause(2, "Secrets", ...SECRETS),
    ...clause(3, "Liability", ...LIABILITY),
  ];
  const after = [
    ...clause(1, "Liability", ...LIABILITY),
    ...clause(2, "Pay", ...PAY),
    ...clause(3, "Secrets", ...SECRETS),
  ];
  const comparison = compare(before, after);
  assert.deepEqual(show(comparison), [
    "to 3 up",
    "~ <1>. Liability",
    ...LIABILITY.map((line) => `~ ${line}`),
    "- <1>. Pay",
    "+ <2>. Pay",
    "- <2>. Secrets",
    "+ <3>. Secrets",
    "from 3 up 3. Liability",
  ]);
  assert.deepEqual(comparison.summary(), { changed: 2, added: 0, removed: 0, moved: 3, sections: [["", 5]] });
  assert.ok(show(compare(after, before)).includes("to 3 down"));
});

test("shows a clause that moved as moved if each of its lines has a number", () => {
  const numbered = (number, title, lines) =>
    clause(number, title, ...lines.map((line, index) => `${number}.${index + 1} ${line}`));
  const before = [...numbered(1, "Secrets", SECRETS), ...numbered(2, "Pay", PAY), ...numbered(3, "Law", LIABILITY)];
  const after = [...numbered(1, "Pay", PAY), ...numbered(2, "Law", LIABILITY), ...numbered(3, "Secrets", SECRETS)];
  assert.deepEqual(show(compare(before, after)).slice(-4), [
    "to 3 down",
    "~ <3>. Secrets",
    `~ <3.1> ${SECRETS[0]}`,
    `~ <3.2> ${SECRETS[1]}`,
  ]);
  assert.equal(compare(before, after).summary().changed, 6);
});

test("does not call moved the clauses that have another number because there is a new one before", () => {
  const after = [...clause(1, "Secrets", ...SECRETS), ...clause(2, "Pay", ...PAY.map((line) => `2.1 ${line}`))];
  const comparison = compare(clause(1, "Pay", ...PAY.map((line) => `1.1 ${line}`)), after);
  assert.deepEqual(comparison.summary(), { changed: 3, added: 3, removed: 0, moved: 0, sections: [["", 6]] });
});

test("still shows a change inside of what moved, and what is gone from it", () => {
  const before = ["one", "two", "three", ...LIABILITY, "Something that only the old one has."];
  const after = [LIABILITY[0], "Nobody answers for a flood or a strike.", "one", "two", "three"];
  assert.deepEqual(show(compare(before, after)), [
    "to 1 up",
    `~ ${LIABILITY[0]}`,
    "- Nobody answers for a <storm> or a strike.",
    "+ Nobody answers for a <flood> or a strike.",
    `from 2 up ${LIABILITY[0]}`,
    "- Something that only the old one has.",
  ]);
});

test("does not call moved what can be there by chance", () => {
  assert.deepEqual(show(compare(["| Yes |", "a", "b", "c"], ["a", "b", "c", "| Yes |"])), ["- | Yes |", "+ | Yes |"]);
  // It is there twice, so nobody knows which one moved.
  const line = LIABILITY[0];
  assert.deepEqual(
    show(compare([line, "a", "b", "c", line, "d", "e", "f"], ["a", "b", "c", "d", "e", "f", line])).filter((row) =>
      row.startsWith("to"),
    ),
    [],
  );
});

test("shows rows of a spreadsheet that moved, with their formulas", () => {
  const row = (name, number) => `A: ${name} and its costs | B: 5 | C: =B${number}*2`;
  const before = ["== Sheet: A", row("Rent", 1), row("Water", 2), row("Gas", 3), row("Food", 4)];
  const after = ["== Sheet: A", row("Water", 1), row("Gas", 2), row("Food", 3), row("Rent", 4)];
  assert.deepEqual(show(compare(before, after, "excel")), [
    `from 1 down ${row("Rent", 1)}`,
    "to 1 down",
    `~ ${row("Rent", 4)}`,
  ]);
});

test("finds a paragraph of a PDF that moved, although its lines end in other places", () => {
  const before = [
    "== Page",
    "Each party answers for its own mistakes and for",
    "the ones of its people.",
    "The client pays within thirty days after the invoice.",
    "The parties keep all secrets for three years.",
  ];
  const after = [
    "== Page",
    "The client pays within thirty days after the invoice.",
    "The parties keep all secrets for three years.",
    "Each party answers for its own",
    "mistakes and for the ones of its people.",
  ];
  assert.deepEqual(show(compare(before, after, "pdf")), [
    `from 2 down ${before[1]}`,
    "to 2 down",
    `~ ${after[3]}`,
    `~ ${after[4]}`,
  ]);
});

test("every line is in the result once, in random texts with parts in another order", () => {
  const random = makeRandom(3);
  for (let round = 0; round < 500; round++) {
    const before = Array.from({ length: 5 + random(30) }, () =>
      random(6) === 0 ? "" : `${random(9)}. the word${random(40)} of a client number ${random(4)}`,
    );
    const after = [...before];
    for (let edit = 0; edit < 4; edit++) {
      const part = after.splice(random(after.length), random(6));
      after.splice(random(after.length + 1), 0, ...part.map((line) => (random(5) === 0 ? `${line} more` : line)));
    }
    if (after.join() === before.join()) continue;
    const comparison = compare(before, after);
    const [shown, gone] = [[], []];
    for (const { kind, from, count, isRepeated, pieces } of compare(before, after).next(10_000).rows) {
      if (kind === "gap")
        shown.push(...comparison.equalRows(from, count).map((row) => row.pieces.map(([text]) => text).join("")));
      else if (kind === "removed") gone.push(1);
      else if (kind === "left") gone.push(...Array(count).fill(1));
      else if (kind !== "arrived" && !isRepeated) shown.push(pieces.map(([text]) => text).join(""));
    }
    assert.deepEqual(shown, after);
    const { added, moved, changed, removed } = comparison.summary();
    if (added + moved + changed + removed > 0) assert.ok(gone.length <= before.length);
  }
});
