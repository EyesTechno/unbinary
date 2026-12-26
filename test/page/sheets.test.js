import assert from "node:assert/strict";
import { test } from "node:test";
import { Comparison } from "../../page/comparison.js";
import { Moves, readSheets } from "../../page/sheets.js";
import { makeRandom } from "../helpers.js";

const compare = (before, after, id = "excel") =>
  new Comparison(...[before, after].map((lines) => ({ id, lines, parts: new Map() })));
const count = ({ changed, added, removed }) => ({ changed, added, removed });
const show = (comparison) =>
  comparison
    .next(1000)
    .rows.filter(({ kind }) => kind === "removed" || kind === "added")
    .map(
      ({ kind, number, pieces }) =>
        `${kind === "added" ? "+" : "-"}${number ?? ""} ${pieces.map(([text, isChanged]) => (isChanged ? `<${text}>` : text)).join("")}`,
    );

test("a new row is the only change, although the formulas below it move", () => {
  const before = [
    "== Sheet: Costs",
    "A: Item | B: Price | C: With tax",
    "A: Rent | B: 100 | C: =B2*Rates!$B$1",
    "A: Water | B: 20 | C: =B3*Rates!$B$1",
    "(2 empty rows)",
    "A: Total | B: =SUM(B2:B3) -> 120",
    "[format A1:C6] bold",
    "",
    "== Names",
    "All: 'Costs'!$A$1:$C$6",
  ];
  const after = [
    "== Sheet: Costs",
    "A: Item | B: Price | C: With tax",
    "A: Rent | B: 100 | C: =B2*Rates!$B$1",
    "A: Gas | B: 30 | C: =B3*Rates!$B$1",
    "A: Water | B: 20 | C: =B4*Rates!$B$1",
    "(2 empty rows)",
    "A: Total | B: =SUM(B2:B4) -> 150",
    "[format A1:C7] bold",
    "",
    "== Names",
    "All: 'Costs'!$A$1:$C$7",
  ];
  assert.deepEqual(show(compare(before, after)), [
    "+3 A: Gas | B: 30 | C: =B3*Rates!$B$1",
    "-6 A: Total | B: =SUM(B2:B3) -> <120>",
    "+7 A: Total | B: =SUM(B2:B4) -> <150>",
  ]);
  assert.deepEqual(show(compare(after, before)).length, 3);
});

test("a formula that points to another row is a change, also if it moved", () => {
  const sheet = (...rows) => ["== Sheet: A", "A: rate | B: 2", ...rows];
  const before = sheet("A: Rent | B: =C2*B1 | C: 5");
  // Now it takes the rate from the wrong row, as when somebody copies a formula without a $.
  const after = sheet("A: Gas | B: 0", "A: Rent | B: =C3*B2 | C: 5");
  assert.deepEqual(show(compare(before, after)), [
    "+2 A: Gas | B: 0",
    "-2 A: Rent | B: =C2*<B1> | C: 5",
    "+3 A: Rent | B: =C3*<B2> | C: 5",
  ]);
  // Without a new row, every number that changes counts.
  assert.equal(compare(sheet("A: Total | B: =SUM(C2:C4)"), sheet("A: Total | B: =SUM(C2:C5)")).summary().changed, 1);
  // The same place in the text of a cell is not a reference.
  assert.deepEqual(
    count(compare(["== Sheet: A", "A: x", "A: Room B2"], ["== Sheet: A", "A: y y", "A: x", "A: Room B3"]).summary()),
    { changed: 1, added: 1, removed: 0 },
  );
});

test("a new column does not mark the cells after it", () => {
  assert.deepEqual(
    show(compare(["== Sheet: A", "A: Rent | B: 5 | C: 7"], ["== Sheet: A", "A: Rent | B: yes | C: 5 | D: 7"])),
    ["-1 A: Rent | B: 5 | C: 7", "+1 A: Rent | B: <yes> | C: 5 | D: 7"],
  );
});

test("follows references with sheets, texts and other files in them", () => {
  const before = [
    "== Sheet: It's (hidden)",
    "A: 1",
    "A: 2",
    "",
    "== Sheet: B",
    "A: 1",
    "(3 empty rows)",
    "A: x | B: ='It''s'!A2+A5+\"A5\"+[1]C!A5+LOG10(5)+$A5+SUM(4:5) -> A5",
    "(row 2)",
    "A: y",
    "[comment A5] Ann: see A5",
  ];
  const after = before.toSpliced(6, 0, "A: new").toSpliced(1, 0, "A: 0");
  const [old, now] = [before, after].map(readSheets);
  assert.deepEqual([...old.numbers], [0, 1, 2, 0, 0, 1, 0, 5, 0, 2, 0]);
  const moves = new Moves(old, now, [
    [1, 2],
    [2, 3],
    [5, 6],
    [7, 9],
  ]);
  assert.equal(moves.follow(before[7], 7), "A: x | B: ='It''s'!A3+A6+\"A5\"+[1]C!A5+LOG10(5)+$A6+SUM(4:6) -> A5");
  assert.equal(moves.follow(before[10], 10), "[comment A6] Ann: see A5");
});

// Inserts and removes rows as Excel does, with formulas that point anywhere, and checks that only these rows come out.
test("only shows the rows that somebody changed, in random sheets", () => {
  const random = makeRandom(7);
  for (let round = 0; round < 500; round++) {
    const rows = Array.from({ length: 5 + random(25) }, (_, id) => ({ id: `r${round}x${id}`, targets: [] }));
    for (const row of rows) row.targets = [rows[random(rows.length)], rows[random(rows.length)], row];
    // Excel writes #REF! in the formulas that point to a row that is gone, so these stay.
    const kept = rows.filter(
      (row) => random(8) > 0 || rows.some(({ targets }) => targets.includes(row) && targets[2] !== row),
    );
    const next = kept.flatMap((row, index) =>
      random(8) === 0 ? [{ id: `n${round}x${index}`, targets: [row] }, row] : [row],
    );
    const write = (list) => [
      "== Sheet: S",
      ...list.map(
        ({ id, targets }) =>
          `A: ${id} | B: =${targets.map((target, at) => `${at === 0 ? "$" : ""}C${at === 0 ? "$" : ""}${list.indexOf(target) + 1}`).join("+")}`,
      ),
    ];
    const comparison = compare(write(rows), write(next));
    const { changed, added, removed } = comparison.summary();
    const [gone, fresh] = [rows.length - kept.length, next.length - kept.length];
    assert.deepEqual(
      [changed + removed, changed + added],
      [gone, fresh],
      write(rows).concat("", write(next), "", show(comparison)).join("\n"),
    );
  }
});

test("a format did not change if it only lost the cells of a row that is gone", () => {
  const rows = ["one", "two", "three", "four", "five", "six"].map((name) => `A: ${name} of the list`);
  const sheet = (names, ...formats) => ({
    id: "excel",
    lines: ["== Sheet: A", ...names, ...formats],
    parts: new Map(),
  });
  const before = sheet(
    rows,
    "[format A1:A3 A5:A6] bold",
    "[format B3 B5] fill FF0000",
    "[format C1:C3] italic",
    "[format D3] color 00FF00",
  );
  const without = rows.filter((_, index) => index !== 2);
  const removed = { changed: 0, added: 0, removed: 1, moved: 0, sections: [["== Sheet: A", 1]] };
  const after = sheet(
    without,
    "[format A1:A2 A4:A5] bold",
    "[format B4] fill FF0000",
    "[format C1:C2] italic",
    "[format D3] color 00FF00",
  );
  // D3 was in the row that is gone, so a D3 there now is another format.
  assert.deepEqual(new Comparison(before, after).summary(), { ...removed, changed: 1, sections: [["== Sheet: A", 2]] });
  const other = sheet(without, "[format A1:A2 A4:A5] bold", "[format B4:B5] fill FF0000", "[format C1:C2] italic");
  assert.deepEqual(new Comparison(sheet(before.lines.slice(1, 7), ...before.lines.slice(7, 10)), other).summary(), {
    ...removed,
    changed: 1,
    sections: [["== Sheet: A", 2]],
  });
});

test("a chart did not change if its cells only moved", () => {
  const sheet = (rows, ...charts) => ["== Sheet: A", ...rows.map((name) => `A: ${name} of the list`), ...charts];
  const before = sheet(["one", "two", "three", "four"], "[chart] Costs", "[series B2:B4 by A2:A4] Costs (bar)");
  const moved = sheet(["new", "one", "two", "three", "four"], "[chart] Costs", "[series B3:B5 by A3:A5] Costs (bar)");
  assert.deepEqual(show(compare(before, moved)), ["+1 A: new of the list"]);
  const shorter = sheet(["one", "three", "four"], "[chart] Costs", "[series B2:B3 by A2:A3] Costs (bar)");
  assert.deepEqual(show(compare(before, shorter)), ["-2 A: two of the list"]);
  const other = sheet(["one", "two", "three", "four"], "[chart] Costs", "[series C2:C4 by A2:A4] Costs (bar)");
  assert.equal(show(compare(before, other)).length, 2);
});
