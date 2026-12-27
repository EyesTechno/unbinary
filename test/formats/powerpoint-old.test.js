import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeOle, makeProperties, placesOf } from "../helpers.js";

const u16 = (...values) => Buffer.from(values.flatMap((value) => [value & 255, (value >> 8) & 255]));
const u32 = (...values) => u16(...values.flatMap((value) => [value & 0xffff, value >>> 16]));

// Records hold bytes or other records. The ones that hold records have a sign in their header.
function record(type, content, { instance = 0, isGroup = Array.isArray(content) } = {}) {
  const bytes = isGroup ? Buffer.concat(content) : content;
  return Buffer.concat([u16((instance << 4) | (isGroup ? 15 : 0), type), u32(bytes.length), bytes]);
}
const string = (text, instance) => record(0x0fba, Buffer.from(text, "utf16le"), { instance });

const TITLE = 0;
const OTHER = 4;
const text = (letters, { kind = OTHER, more = [] } = {}) => [
  record(0x0f9f, u32(kind)),
  record(0x0fa0, Buffer.from(letters, "utf16le")),
  ...more,
];
const shape = (...parts) => record(0xf004, parts);
const box = (letters, options) => shape(record(0xf00d, text(letters, options)));
const outlineBox = (number) => shape(record(0xf00d, [record(0x0f9e, u32(number))]));
const property = (id, value) => Buffer.concat([u16(id), u32(value)]);
const picture = shape(record(0xf00b, property(0x4104, 1), { instance: 1 }));
const cell = (left, top, letters) =>
  shape(record(0xf00f, u32(left, top, left + 10, top + 10)), record(0xf00d, text(letters)));
const table = (...cells) => record(0xf003, [shape(record(0xf122, property(0x039f, 1), { instance: 1 })), ...cells]);
const drawing = (shapes) => record(0x040c, [record(0xf002, [record(0xf003, [shape(), ...shapes])])]);

const comment = (author, words) =>
  record(0x1388, [record(0x138a, [record(0x138b, [record(0x2ee0, [string(author, 0), string(words, 1)])])])]);
const showInfo = (flags) => record(0x03f9, Buffer.concat([Buffer.alloc(10), u16(flags), Buffer.alloc(4)]));
const link = (number, url) => record(0x0fd7, [record(0x0fd3, u32(number)), string(url, 1)]);

const DOCUMENT = 1;
const EDIT_BYTES = 28;

// Makes a presentation from { shapes, outline, notes, info, more } for each slide.
function makeSlides(slides, { links = [], before = {}, token = 0xe391c05f, folder = "", ...others } = {}) {
  const listed = slides.map(({ outline = [] }, index) => [slideAtom(index + 2, 256 + index), ...outline].flat());
  const withNotes = slides.flatMap(({ notes }, index) => (notes ? [{ notes, id: 256 + index }] : []));
  const notePages = withNotes.map(({ notes, id }) =>
    record(0x03f0, [record(0x03f1, u32(id, 0)), drawing([box(notes)])]),
  );
  const firstNote = slides.length + 2;
  const document = record(0x03e8, [
    record(0x0409, links),
    record(0x0ff0, listed.flat()),
    record(
      0x0ff0,
      withNotes.map((_, index) => slideAtom(firstNote + index, 0)),
      { instance: 2 },
    ),
  ]);
  const pages = slides.map(({ shapes = [], more = [] }) => record(0x03ee, [drawing(shapes), ...more]));
  return makeFile([document, ...pages, ...notePages], { before, token, folder, others });
}

const slideAtom = (number, id) => record(0x03f3, u32(number, 0, 0, id, 0));

// Puts the records one after the other, then where they are, and then the edit that says it. `before` has older
// versions of some of them, by their number, as in a file that PowerPoint saved quickly.
function makeFile(records, { before, token, folder, others }) {
  const older = Object.entries(before);
  const start = older.length > 0 ? older.reduce((size, [, { length }]) => size + length, 0) : 0;
  const oldPlaces = placesOf(
    older.map(([, bytes]) => bytes),
    0,
  );
  const oldList = record(0x1772, u32(...older.flatMap(([number], index) => [(1 << 20) | number, oldPlaces[index]])));
  const oldEdit = editAt(start, 0);
  const next = start + oldList.length + oldEdit.length;
  const places = placesOf(records, next);
  const list = record(0x1772, u32(((records.length << 20) | DOCUMENT) >>> 0, ...places));
  const listPlace = next + Buffer.concat(records).length;
  const edit = editAt(listPlace, start + oldList.length);
  const parts = [...older.map(([, bytes]) => bytes), oldList, oldEdit, ...records, list, edit];
  return makeOle({
    [`${folder}Current User`]: record(0x0ff6, u32(20, token, listPlace + list.length, 0)),
    [`${folder}PowerPoint Document`]: Buffer.concat(parts),
    ...others,
  });
}

const editAt = (list, last) =>
  record(0x0ff5, Buffer.concat([u32(0, 0, last, list, DOCUMENT), Buffer.alloc(EDIT_BYTES - 20)]));

test("shows the slides with their titles, texts and notes", async (t) => {
  const file = makeSlides([
    { shapes: [box("Sales by region"), box("Results of 2024", { kind: TITLE })], notes: "Say that the south is late." },
    { shapes: [picture, box("One\rTwo\vthree")] },
  ]);
  assert.deepEqual(await contentOf(t, file), [
    "== Slide: Results of 2024",
    "Sales by region",
    "[notes] Say that the south is late.",
    "",
    "== Slide",
    "[picture]",
    "One",
    "Two",
    "three",
  ]);
});

test("shows the texts that are in the list of slides and not in their shapes", async (t) => {
  const outline = [text("Plan", { kind: TITLE }), text("First", { kind: 1 })];
  const [title, ...lines] = await contentOf(t, makeSlides([{ shapes: [outlineBox(1), outlineBox(0)], outline }]));
  assert.equal(title, "== Slide: Plan");
  assert.deepEqual(lines, ["First"]);
});

test("shows the levels of lists, also after other formats", async (t) => {
  const [BOLD_BULLET, TABS] = [0x81, 0x100000];
  const style = record(
    0x0fa1,
    Buffer.concat([
      ...[u32(4), u16(0), u32(BOLD_BULLET), u16(1, 0x2022)],
      ...[u32(4), u16(1), u32(TABS), u16(1, 576, 0)],
      ...[u32(6), u16(2), u32(0)],
    ]),
  );
  const lines = await contentOf(t, makeSlides([{ shapes: [box("One\rTwo\rThree", { more: [style] })] }]));
  assert.deepEqual(lines, ["== Slide", "One", "  Two", "    Three"]);
});

test("shows links, and says what PowerPoint fills in", async (t) => {
  const toLink = [
    record(0x0ff2, [record(0x0ff3, u32(0, 7, 0, 0))]),
    record(0x0fdf, u32(4, 8)),
    record(0x0fd8, u32(15)),
  ];
  const file = makeSlides(
    [{ shapes: [box("See here, page *", { more: toLink }), box("*", { more: [record(0x0fd8, u32(0))] })] }],
    { links: [link(7, "https://example.com/")] },
  );
  assert.deepEqual(await contentOf(t, file), ["== Slide", "See [here](https://example.com/), page [slide number]"]);
});

test("shows tables as one line for each row", async (t) => {
  const cells = [cell(20, 0, "Price"), cell(0, 0, "Service"), cell(0, 10, "Support"), cell(20, 10, "200\rEuros")];
  const lines = await contentOf(t, makeSlides([{ shapes: [table(...cells)] }]));
  assert.deepEqual(lines, ["== Slide", "| Service | Price |", "| Support | 200<br>Euros |"]);
});

test("shows comments and which slides are hidden", async (t) => {
  const more = [showInfo(4), comment("Ana", "Is it right?\rCheck it")];
  const lines = await contentOf(t, makeSlides([{ shapes: [box("Plan", { kind: TITLE })], more }]));
  assert.deepEqual(lines, ["== Slide: Plan (hidden)", "[comment] Ana: Is it right?", "Check it"]);
});

test("does not show the old version of a slide, which stays in the file", async (t) => {
  const old = record(0x03ee, [drawing([box("Secret")])]);
  const lines = await contentOf(t, makeSlides([{ shapes: [box("Public")] }], { before: { 2: old } }));
  assert.deepEqual(lines, ["== Slide", "Public"]);
});

test("reads the slides for PowerPoint 97 in a file that also has the ones for 95", async (t) => {
  const file = makeSlides([{ shapes: [box("Plan")] }], {
    folder: "PP97_DUALSTORAGE/",
    "Current User": Buffer.alloc(20),
    "PowerPoint Document": Buffer.alloc(20),
  });
  assert.deepEqual(await contentOf(t, file), ["== Slide", "Plan"]);
});

test("shows the properties and the parts", async (t) => {
  const file = makeSlides([{}], { "\x05SummaryInformation": makeProperties({ 2: "Results", 4: "Ana" }) });
  const { text: shown } = await convertBytes(t, file);
  assert.match(shown, /== Slide\n\n== Properties\nTitle: Results\nAuthor: Ana\n\n== Parts\n/);
  assert.match(shown, /\n\(text and formats\) \d+ bytes [\da-f]{16}\n/);
});

test("says why it cannot read a file", async (t) => {
  const locked = await convertBytes(t, makeSlides([{}], { token: 0xf3d1c4df }));
  assert.match(locked.problem, /encrypted/);
  const damaged = makeOle({ "Current User": Buffer.alloc(40), "PowerPoint Document": Buffer.alloc(0) });
  assert.doesNotMatch((await convertBytes(t, damaged)).text, /Slide:/);
  const outside = makeOle({
    "Current User": record(0x0ff6, u32(20, 0xe391c05f, 9999, 0)),
    "PowerPoint Document": Buffer.alloc(9),
  });
  assert.match((await convertBytes(t, outside)).problem, /damaged/);
});
