import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeOle, makeProperties, placesOf } from "../helpers.js";

const u16 = (...values) => Buffer.from(values.flatMap((value) => [value & 255, (value >> 8) & 255]));
const u32 = (value) => u16(value & 0xffff, value >>> 16);
const f64 = (value) => {
  const bytes = Buffer.alloc(8);
  bytes.writeDoubleLE(value);
  return bytes;
};
const record = (type, ...parts) => {
  const data = Buffer.concat(parts.map((part) => Buffer.from(part)));
  return Buffer.concat([u16(type, data.length), data]);
};
const start = (kind, version = 0x600) => record(0x809, u16(version, kind, 0, 0));
const END = record(0x0a);
// Letters with one byte, after the byte that says so.
const letters = (value) => Buffer.from(`\0${value}`, "latin1");
const wide = (value) => Buffer.concat([[1], Buffer.from(value, "utf16le")].map((part) => Buffer.from(part)));

// A workbook with its records before the sheets, and the ones of each sheet as { name, records, state, kind }.
function workbook(globals, sheets) {
  const lists = sheets.map(
    ({ name, state = 0, kind = 0 }) =>
      (at) =>
        record(0x85, u32(at), [state, kind, name.length], letters(name)),
  );
  const size = [start(5), ...globals, ...lists.map((make) => make(0)), END].reduce((sum, part) => sum + part.length, 0);
  const parts = sheets.map(({ records }) => Buffer.concat([start(0x10), ...records, END]));
  const places = placesOf(parts, size);
  const listed = lists.map((make, index) => make(places[index]));
  return Buffer.concat([start(5), ...globals, ...listed, END, ...parts]);
}
const makeExcel = (globals, sheets, others = {}) => makeOle({ Workbook: workbook(globals, sheets), ...others });
const one = (records, globals = []) => makeExcel(globals, [{ name: "Budget", records }]);

const number = (row, column, value, style = 0) => record(0x203, u16(row, column, style), f64(value));
const label = (row, column, value) => record(0x204, u16(row, column, 0, value.length), letters(value));
const formula = (row, column, pieces, result = f64(0), extra = []) =>
  record(0x06, u16(row, column, 0), result, u16(0), u32(0), u16(pieces.length), pieces, extra);
const strings = (...values) => u16(values.length, 0, values.length, 0);

// Pieces of formulas: references with "$" have a zero, and the others the two highest bits.
const cell = (row, column, isFree = true) =>
  Buffer.concat([[0x44], u16(row, column | (isFree ? 0xc000 : 0))].map((part) => Buffer.from(part)));
const whole = (value) => Buffer.from([0x1e, ...u16(value)]);
const join = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));

test("shows rows, with every kind of value", async (t) => {
  const texts = record(0xfc, strings("a", "b"), u16(4), letters("Rent"), u16(2), wide("ñ€"));
  const rows = [
    record(0xfd, u16(1, 0, 0), u32(1)),
    record(0xfd, u16(1, 1, 0), u32(0)),
    number(1, 2, 0.1 + 0.2),
    // Numbers with fewer bits: 12.34 as a hundredth of 1234, and 1.5 as the start of a normal one.
    record(0xbd, u16(3, 0, 0), u32((1234 << 2) | 3), u16(0), u32(0x3ff80000), u16(1)),
    record(0x27e, u16(3, 2, 0), u32((-7 << 2) | 2)),
    record(0x205, u16(3, 3, 0), [1, 0]),
    record(0x205, u16(3, 4, 0), [42, 1]),
    label(3, 5, "12"),
    record(0x201, u16(3, 6, 0)),
  ];
  assert.deepEqual(await contentOf(t, one(rows, [texts])), [
    "== Sheet: Budget",
    "(1 empty row)",
    "A: ñ€ | B: Rent | C: 0.3",
    "(1 empty row)",
    'A: 12.34 | B: 1.5 | C: -7 | D: TRUE | E: #N/A | F: "12"',
  ]);
});

test("reads texts that go on in the next record", async (t) => {
  const first = join(strings("a", "b"), u16(6), letters("abc"));
  // The rest has letters of two bytes, and then a text with formats, which are left out.
  const rest = join(wide("ñop"), u16(2), [8], u16(1), Buffer.from("hi"), u32(0));
  const rows = [record(0xfd, u16(0, 0, 0), u32(0)), record(0xfd, u16(0, 1, 0), u32(1))];
  assert.deepEqual(await contentOf(t, one(rows, [record(0xfc, first), record(0x3c, rest)])), [
    "== Sheet: Budget",
    "A: abcñop | B: hi",
  ]);
});

test("shows dates by the format of the cell", async (t) => {
  const format = (id) => record(0xe0, u16(0, id), Buffer.alloc(16));
  const styles = [record(0x41e, u16(170, 4), letters("d/mm")), format(0), format(14), format(170), format(46)];
  const rows = [number(0, 0, 45322, 0), number(0, 1, 45322.5, 1), number(0, 2, 45322, 2), number(0, 3, 1.5, 3)];
  assert.deepEqual(await contentOf(t, one(rows, styles)), [
    "== Sheet: Budget",
    "A: 45322 | B: 2024-01-31 12:00:00 | C: 2024-01-31 | D: 36:00:00",
  ]);
  const mac = await contentOf(t, one([number(0, 0, 1, 1)], [...styles, record(0x22, u16(1))]));
  assert.equal(mac[1], "A: 1904-01-02");
});

test("puts formulas together again", async (t) => {
  const rows = [
    // =(A1+$B$2)*2
    formula(0, 2, join(cell(0, 0), cell(1, 1, false), [3, 0x15], whole(2), [5]), f64(6)),
    // =IF(A1>1,"a""b",) with the hints that Excel leaves for itself
    formula(
      1,
      2,
      join(cell(0, 0), whole(1), [0x0d, 0x19, 2, 0, 0, 0x17, 3], letters('a"b'), [0x16, 0x42, 3, 1, 0]),
      join([0, 0, 0, 0, 0, 0], u16(0xffff)),
    ),
    record(0x207, u16(3), letters('a"b')),
    // =SUM(A1:B2)&PI() and an error
    formula(
      2,
      2,
      join([0x25], u16(0, 1, 0xc000, 0xc001), [0x19, 0x10, 0, 0, 0x41], u16(19), [8]),
      join([2, 0, 15, 0, 0, 0], u16(0xffff)),
    ),
    // ={1,"x";TRUE,#N/A}
    formula(
      3,
      2,
      join([0x60], Buffer.alloc(7)),
      f64(1),
      join([1], u16(1), [1], f64(1), [2], u16(1), letters("x"), [4, 1], Buffer.alloc(7), [16, 42], Buffer.alloc(7)),
    ),
    formula(4, 2, join([0x41], u16(9999))),
  ];
  assert.deepEqual(await contentOf(t, one(rows)), [
    "== Sheet: Budget",
    "C: =(A[row]+$B$2)*2 -> 6",
    'C: =IF(A1>1,"a""b",) -> a"b',
    "C: =SUM(A1:B[row-1])&PI() -> #VALUE!",
    'C: ={1,"x";TRUE,#N/A} -> 1',
    "C: =? -> 0",
  ]);
});

test("moves formulas that several cells share", async (t) => {
  const link = (row, column) => join([1], u16(row, column));
  // One cell to the left, and always the first row.
  const shared = join([0x4c], u16(0, 0x40ff));
  const rows = [
    formula(1, 1, link(1, 1)),
    record(0x4bc, u16(1, 2), [1, 1, 0, 2], u16(shared.length), shared),
    formula(2, 1, link(1, 1)),
    formula(3, 1, link(3, 1)),
    record(0x221, u16(3, 3), [1, 1], u16(0), u32(0), u16(3), whole(5)),
    formula(4, 1, join([2], u16(4, 1))),
    record(0x236, u16(4, 5), [1, 2], u16(0, 0, 0, 0, 0)),
    formula(6, 1, link(9, 9)),
  ];
  assert.deepEqual(await contentOf(t, one(rows)), [
    "== Sheet: Budget",
    "(1 empty row)",
    "B: =A$1 -> 0",
    "B: =A$1 -> 0",
    "B: {=5} -> 0",
    "B: {data table B5:C6} -> 0",
    "(1 empty row)",
    "B: =? -> 0",
  ]);
});

test("shows names and references to other sheets and files", async (t) => {
  const name = (value, pieces, { flags = 0, sheet = 0 } = {}) =>
    record(0x18, u16(flags), [0, value.length], u16(pieces.length, 0, sheet), Buffer.alloc(4), letters(value), pieces);
  const globals = [
    record(0x1ae, u16(2, 0x0401)),
    record(0x1ae, u16(1, 10), letters("\x01\x01Ca\x03x.xls"), u16(3), letters("Old")),
    record(0x17, u16(3), u16(0, 1, 1), u16(1, 0, 0), u16(0, 0xffff, 0xffff)),
    name("Tax", join([0x1f], f64(0.21))),
    name("\x06", join([0x3b], u16(0, 0, 9, 0, 1)), { flags: 0x20, sheet: 2 }),
    name("_xlfn.IFERROR", join([0x1c, 29])),
  ];
  const rows = [
    formula(0, 0, join([0x3a], u16(0, 0, 0xc000), [0x5a], u16(1, 1, 1), [3])),
    formula(1, 0, join([0x23], u16(1, 0), [0x3a], u16(2, 0, 0), [5])),
  ];
  const lines = await contentOf(
    t,
    makeExcel(globals, [
      { name: "One", records: rows },
      { name: "It's 2", records: [], state: 2 },
    ]),
  );
  assert.deepEqual(lines, [
    "== Sheet: One",
    "A: ='It''s 2'!A1+'C:\\a\\[x.xls]Old'!$B$2 -> 0",
    "A: =Tax*#REF!$A$1 -> 0",
    "",
    "== Sheet: It's 2 (veryHidden)",
    "",
    "== Names",
    "Tax: 0.21",
    "_xlnm.Print_Area (It's 2): 'It''s 2'!$A$1:$B$10",
  ]);
});

test("shows links, comments, and what is merged, hidden, frozen or protected", async (t) => {
  const text = (value) => join(u32(value.length + 1), Buffer.from(`${value}\0`, "utf16le"));
  const url = Buffer.from("https://example.com/\0", "utf16le");
  const link = (row, flags, ...parts) =>
    record(0x1b8, u16(row, row, 0, 1), Buffer.alloc(16), u32(2), u32(flags), ...parts);
  const rows = [
    record(0x12, u16(1)),
    record(0x13, u16(0xcafe)),
    record(0x7d, u16(1, 2, 0, 0, 1, 0)),
    record(0x208, u16(4, 0, 0, 0, 0, 0, 0x20, 0)),
    record(0xe5, u16(1, 0, 1, 0, 1)),
    record(0x23e, u16(0x08, 0, 0), Buffer.alloc(12)),
    record(0x41, u16(0, 1, 1, 0, 0)),
    link(2, 0x0b, Buffer.from("e0c9ea79f9bace118c8200aa004ba90b", "hex"), u32(url.length), url, text("top")),
    link(0, 0x08, text("Other!A1")),
    record(0x5d, u16(0x15, 0x12, 0x19, 7)),
    record(0x1b6, Buffer.alloc(10), u16(10, 0), u32(0)),
    record(0x3c, letters("Ann:\nWhy?\n")),
    record(0x3c, u32(0)),
    record(0x1c, u16(1, 1, 0, 7, 3), letters("Ann")),
    // A chart has its own start and end inside the sheet, and its cells are not of this one.
    start(0x20),
    number(8, 8, 8),
    END,
  ];
  const lines = await contentOf(t, one(rows));
  assert.deepEqual(lines, [
    "== Sheet: Budget",
    "[merged] A1:B2",
    "[hidden] B:C 5:5",
    "[frozen] 1 row",
    "[protected] with a password",
    "[link A1:B1] Other!A1",
    "[link A3:B3] https://example.com/#top",
    "[comment B2] Ann: Why?\\n",
  ]);
});

test("shows the text of shapes after the comments, and not the boxes of these again", async (t) => {
  const [COMMENT, RECTANGLE, BUTTON] = [0x19, 2, 7];
  const box = (kind, number, text) => [
    record(0x5d, u16(0x15, 0x12, kind, number)),
    record(0x1b6, Buffer.alloc(10), u16(text.length, 0), u32(0)),
    ...(text ? [record(0x3c, wide(text)), record(0x3c, u32(0))] : []),
  ];
  const rows = [
    number(0, 0, 1),
    ...box(RECTANGLE, 1, "Do not\nedit €"),
    ...box(COMMENT, 2, "Why?"),
    ...box(RECTANGLE, 3, ""),
    ...box(BUTTON, 4, "Send"),
    // A comment whose box says that it is something else, and a box without its comment.
    ...box(RECTANGLE, 5, "Since when?"),
    ...box(COMMENT, 6, "Lost"),
    record(0x1c, u16(1, 1, 0, 2, 3), letters("Ann")),
    record(0x1c, u16(2, 1, 0, 5, 3), letters("Bob")),
  ];
  assert.deepEqual(await contentOf(t, one(rows)), [
    "== Sheet: Budget",
    "A: 1",
    "[comment B2] Ann: Why?",
    "[comment B3] Bob: Since when?",
    "[shape] Do not<br>edit €",
    "[shape] Send",
  ]);
});

test("reads files of Excel 95, which have the letters of one country", async (t) => {
  const sheet = join(
    start(0x10, 0x500),
    record(0x204, u16(0, 0, 0, 4), Buffer.from([0xcf, 0xf0, 0xe8, 0xe2])),
    formula(0, 1, join([0x44], u16(0xc001), [0]), f64(2)),
    END,
  );
  const head = (at) =>
    join(start(5, 0x500), record(0x42, u16(1251)), record(0x85, u32(at), [0, 0, 1], Buffer.from("A")), END);
  const book = join(head(head(0).length), sheet);
  assert.deepEqual(await contentOf(t, makeOle({ Book: book })), ["== Sheet: A", "A: Прив | B: =A2 -> 2"]);
});

test("shows the properties, and all the parts inside", async (t) => {
  const others = {
    "\x05SummaryInformation": makeProperties({ 2: "Costs", 4: "Ann", 8: "Bob", 6: "One\r\ntwo" }),
    "\x05DocumentSummaryInformation": makeProperties(
      { 15: "Acme" },
      { 2: "x-1", 3: 7, names: { 2: "Client", 3: "Year" } },
    ),
    "_VBA_PROJECT_CUR/VBA": Buffer.alloc(5000, 1),
  };
  const { text } = await convertBytes(t, makeExcel([], [{ name: "Budget", records: [] }], others));
  assert.match(
    text,
    /== Properties\nTitle: Costs\nAuthor: Ann\nCompany: Acme\nDescription: One<br>two\nClient \(custom\): x-1\nYear \(custom\): 7\n\n== Parts\n/,
  );
  assert.match(
    text,
    /\n== Parts\n\(macros\) 5000 bytes [\da-f]{16}\n\(text and formats\) \d+ bytes [\da-f]{16}\n\(settings and properties\)/,
  );
});

test("says when one is encrypted, damaged or too old", async (t) => {
  const problemOf = async (bytes) => (await convertBytes(t, bytes)).problem;
  assert.equal(await problemOf(one([], [record(0x2f, u16(1))])), "it is encrypted");
  assert.equal(await problemOf(makeOle({ Workbook: start(5, 0x400) })), "it is of a version of Excel that is too old");
  const good = one([label(0, 0, "x")]);
  assert.equal(await problemOf(good.subarray(0, 700)), "its container is damaged");
  const cut = workbook([], [{ name: "A", records: [label(0, 0, "x".repeat(50))] }]);
  assert.equal(await problemOf(makeOle({ Workbook: cut.subarray(0, -20) })), "the workbook is damaged");
  // The table of the container says that a sector comes after itself.
  const loop = one([label(0, 0, "x".repeat(6000))]);
  const table = loop.length - 512;
  for (let at = 0; at < 20; at++) loop.writeUInt32LE(at, table + at * 4);
  assert.equal(await problemOf(loop), "its container is damaged");
});
