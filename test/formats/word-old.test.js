import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeOle, makeProperties } from "../helpers.js";

const u16 = (...values) => Buffer.from(values.flatMap((value) => [value & 255, (value >> 8) & 255]));
const u32 = (...values) => u16(...values.flatMap((value) => [value & 0xffff, value >>> 16]));
const join = (...parts) => Buffer.concat(parts.map((part) => Buffer.from(part)));
const change = (code, ...bytes) => [...u16(code), ...bytes];

const SPECIAL = change(0x0855, 1);
const DELETED = change(0x0800, 0x81);
const INSERTED = change(0x0801, 1);
const IN_TABLE = change(0x2416, 1);
const ROW_END = [...IN_TABLE, ...change(0x2417, 1)];
const inner = (...more) => [...IN_TABLE, ...change(0x6649, ...u32(2)), ...more];

// Text with its format, and a paragraph with its style and format. The last letter of a paragraph is what ends it.
const run = (text, format = []) => ({ text, format });
const paragraph = (runs, { style = 0, format = [], end = "\r" } = {}) => {
  return { runs: [runs].flat().map((part) => (typeof part === "string" ? run(part) : part)), style, format, end };
};
const field = (code, result) => [
  run("\x13", SPECIAL),
  run(code),
  run("\x14", SPECIAL),
  run(result),
  run("\x15", SPECIAL),
];

// Each style has its number, the one it is based on, and its changes for paragraphs and for words.
const STYLES = [
  [0],
  [1, 0],
  [2, 1],
  [94, 0, change(0x460b, 1, 0)],
  undefined,
  [94, 1],
  [94, 0, change(0x2461, 1), change(0x0835, 1)],
];

function makeStyles() {
  const styles = STYLES.map((style) => {
    if (!style) return u16(0);
    const [id, parent = 0xfff, format = [], words = []] = style;
    const size = format.length + 2;
    const bytes = join(
      u16(id, 1 | (parent << 4), 2, 0, 0),
      u16(1),
      Buffer.from("S\0", "utf16le"),
      u16(size, 0),
      format,
      format.length % 2 ? [0] : [],
      u16(words.length),
      words,
    );
    return join(u16(bytes.length), bytes);
  });
  return join(u16(18), u16(STYLES.length, 10), Buffer.alloc(14), ...styles);
}

// The formats in pages of 512 bytes. Here each one has its own page.
function makePages(items, isParagraph) {
  return items.map(({ from, to, style, format }) => {
    const page = Buffer.alloc(512);
    u32(from, to).copy(page);
    page[511] = 1;
    page[8] = 100;
    const bytes = isParagraph ? join(u16(style), format, format.length % 2 ? [0] : []) : Buffer.from(format);
    // For paragraphs the size is in pairs of bytes, after a zero.
    join(isParagraph ? [0, bytes.length / 2] : [bytes.length], bytes).copy(page, 200);
    return page;
  });
}

// The parts of the text are lists of paragraphs, and the tables are the bytes of each by its number in the header.
function makeDocument({
  main,
  footnotes = [],
  headers = [],
  comments = [],
  endnotes = [],
  boxes = [],
  tables = {},
  flags = 0,
  isShort = false,
  others = {},
}) {
  const start = 1536;
  const width = isShort ? 1 : 2;
  const [characters, paragraphs] = [[], []];
  let text = "";
  const lengths = [main, footnotes, headers, [], comments, endnotes, boxes, []].map((story) => {
    const before = text.length;
    for (const { runs, style, format, end } of story) {
      const from = start + text.length * width;
      for (const part of [...runs, run(end)]) {
        const place = start + text.length * width;
        text += part.text;
        if (part.format.length > 0)
          characters.push({ from: place, to: start + text.length * width, format: part.format });
      }
      paragraphs.push({ from, to: start + text.length * width, style, format });
    }
    return text.length - before;
  });
  const letters = Buffer.from(text, isShort ? "latin1" : "utf16le");
  const pages = [];
  const firstPage = Math.ceil((start + letters.length) / 512);
  const index = (items, isParagraph) => {
    const numbers = makePages(items, isParagraph).map((page) => firstPage + pages.push(page) - 1);
    return join(u32(...items.map(({ from }) => from), items.at(-1)?.to ?? 0), u32(...numbers));
  };
  const pieces = join(u32(0, text.length), u16(0), u32(isShort ? ((start * 2) | 0x40000000) >>> 0 : start), u16(0));
  const all = {
    1: makeStyles(),
    12: index(characters, false),
    13: index(paragraphs, true),
    33: join([2], u32(pieces.length), pieces),
    ...tables,
  };

  const header = Buffer.alloc(start);
  u16(0xa5ec, 0xc1).copy(header);
  u16(flags).copy(header, 10);
  u32(...lengths).copy(header, 76);
  let at = 0;
  for (const [number, bytes] of Object.entries(all)) {
    u32(at, bytes.length).copy(header, 154 + number * 8);
    at += bytes.length;
  }
  const body = join(header, letters, Buffer.alloc(firstPage * 512 - start - letters.length), ...pages);
  return makeOle({ WordDocument: body, "0Table": join(...Object.values(all)), ...others });
}

test("shows paragraphs, headings and lists", async (t) => {
  const main = [
    paragraph("Terms", { style: 1 }),
    paragraph("Pay — in 30 days.\x0bThanks\x1e2 co\x1fop"),
    paragraph("Smaller", { style: 2 }),
    paragraph("one", { format: [...change(0x260a, 0), ...change(0x460b, 2, 0)] }),
    paragraph("two", { format: [...change(0x260a, 1), ...change(0x460b, 2, 0)] }),
    paragraph("from its style", { style: 3 }),
    paragraph("not in it", { style: 3, format: change(0x460b, 0, 0) }),
    paragraph("a heading, by the one it is based on", { style: 5 }),
    paragraph("𝄞\x07"),
  ];
  assert.deepEqual(await contentOf(t, makeDocument({ main })), [
    "# Terms",
    "Pay — in 30 days.",
    "Thanks\u20112 coop",
    "## Smaller",
    "- one",
    "  - two",
    "- from its style",
    "not in it",
    "# a heading, by the one it is based on",
    "𝄞",
    "",
    "",
    "== Formats",
    '"from its style" to "not in it": style S',
  ]);
});

test("reads letters of one byte", async (t) => {
  assert.deepEqual(await contentOf(t, makeDocument({ main: [paragraph("\x93Sí\x94 \x80")], isShort: true })), [
    "“Sí” €",
  ]);
});

test("shows tables as rows, also inside others", async (t) => {
  const cell = (text, format = IN_TABLE) => paragraph(text, { format, end: "\x07" });
  const main = [
    paragraph("Before"),
    cell("a"),
    paragraph("two", { format: IN_TABLE }),
    cell("lines"),
    cell("", ROW_END),
    cell("b"),
    paragraph("x", { format: inner(...change(0x244b, 1)) }),
    paragraph("y", { format: inner(...change(0x244b, 1)) }),
    paragraph("", { format: inner(...change(0x244c, 1)) }),
    cell("c"),
    cell("", ROW_END),
    paragraph("After"),
  ];
  assert.deepEqual(await contentOf(t, makeDocument({ main })), [
    "Before",
    "| a | two<br>lines |",
    "| b | | x | y |<br>c |",
    "After",
  ]);
});

test("shows tracked changes, links, pictures and symbols", async (t) => {
  const fonts = join(u16(1, 0), [45], Buffer.alloc(39), Buffer.from("Ab\0", "utf16le"));
  const main = [
    paragraph(["Due in ", run("30", DELETED), run("14", INSERTED), " days"]),
    paragraph([
      "See ",
      ...field(' HYPERLINK "https://example.com/a" \\t "_blank" ', "this"),
      ", page ",
      ...field(" PAGE ", "3"),
      " or ",
      ...field(" PAGEREF a ", "?"),
      ".",
    ]),
    paragraph([
      ...field(' HYPERLINK \\l "top" ', "up"),
      " ",
      ...field(' HYPERLINK "https://example.com/b" \\l "end" ', "there"),
      " ",
      ...field(
        ` IF ${field(" X ", "hidden")
          .map(({ text }) => text)
          .join("")} `,
        "shown",
      ),
    ]),
    paragraph([
      run("\x01", SPECIAL),
      run("\x08", SPECIAL),
      run("(", change(0x6a09, 0, 0, 0xb7, 0xf0)),
      run("\x01", [...SPECIAL, ...change(0x0806, 1)]),
    ]),
    // One that does not end hides nothing.
    paragraph([run("\x13", SPECIAL), "rest"]),
  ];
  assert.deepEqual(await contentOf(t, makeDocument({ main, tables: { 15: fonts } })), [
    "Due in [-30-]{+14+} days",
    "See [this](https://example.com/a), page [number] or ?.",
    "up [there](https://example.com/b#end) shown",
    "[picture][drawing][symbol Ab F0B7]",
    "rest",
  ]);
});

test("shows a deleted paragraph mark, which joins two paragraphs", async (t) => {
  const main = [
    paragraph(["One", run("\r", DELETED)], { end: "" }),
    paragraph("two"),
    paragraph([run("Old.\r", DELETED)], { end: "" }),
    paragraph("Last"),
  ];
  assert.deepEqual(await contentOf(t, makeDocument({ main })), ["One[-¶-]", "two", "[-Old.¶-]", "Last"]);
});

test("shows a new paragraph mark, which cuts a paragraph in two", async (t) => {
  const main = [
    paragraph(["One", run("\r", INSERTED)], { end: "" }),
    paragraph("two"),
    paragraph([run("New.\r", INSERTED)], { end: "" }),
    paragraph("Last"),
  ];
  assert.deepEqual(await contentOf(t, makeDocument({ main })), ["One{+¶+}", "two", "{+New.¶+}", "Last"]);
});

test("shows notes, comments, headers and text boxes", async (t) => {
  const mark = (code) => run(code, SPECIAL);
  const comment = Buffer.alloc(30);
  comment.writeUInt16LE(1, 20);
  const bytes = makeDocument({
    main: [paragraph(["One", mark("\x02"), " two", mark("\x05"), " three", mark("\x02")])],
    footnotes: [paragraph([mark("\x02"), " First"]), paragraph("")],
    comments: [paragraph([mark("\x05"), "Why?"]), paragraph("Say it"), paragraph("")],
    endnotes: [paragraph([mark("\x02"), " Last"]), paragraph("")],
    headers: [paragraph("Sep"), paragraph("Top"), paragraph(""), paragraph("")],
    boxes: [paragraph("Inside"), paragraph(""), paragraph("")],
    tables: {
      2: join(u32(3, 100), u16(1)),
      3: u32(0, 8, 9),
      4: join(u32(8, 100), comment),
      5: u32(0, 13, 14),
      11: u32(0, 4, 4, 4, 4, 4, 4, 4, 9, 9, 9, 9, 9, 10),
      36: join(u16(3), Buffer.from("Bob", "utf16le"), u16(3), Buffer.from("Ann", "utf16le")),
      46: join(u32(15, 100), u16(1)),
      47: u32(0, 7, 8),
      56: join(u32(0, 8, 9), Buffer.alloc(44)),
    },
  });
  assert.deepEqual(await contentOf(t, bytes), [
    "One[footnote 1] two[comment 1] three[endnote 1]",
    "",
    "== Footnotes",
    "[footnote 1] First",
    "",
    "== Endnotes",
    "[endnote 1] Last",
    "",
    "== Comments",
    "[comment 1] Ann: Why?",
    "Say it",
    "",
    "== Headers and footers",
    "[header] Top",
    "",
    "== Text boxes",
    "[text box] Inside",
  ]);
});

test("shows what somebody chose in the check boxes and lists of forms", async (t) => {
  const text = (letters) => join(u16(letters.length), Buffer.from(letters, "utf16le"), u16(0));
  const start = (flags) => join(u32(0xffffffff), u16(flags, 0, 20), text("Name"));
  const box = (chosen, usual) => join(start(1 | (chosen << 2)), u16(usual), ...Array(5).fill(text("")));
  const entry = (letters) => join(u16(letters.length), Buffer.from(letters, "utf16le"));
  const entries = join(u16(0xffff, 2, 0), entry("Card"), entry("Cash €"));
  const list = (chosen) => join(start(2 | (chosen << 2)), u16(0), ...Array(5).fill(text("Help")), entries);
  const link = Buffer.alloc(40, 8);
  const forms = [box(1, 0), box(0, 1), box(25, 1), list(1), list(25), list(7), start(0), link, list(1).subarray(0, -9)];

  // Each one has its size, the size of what comes before its data, and its data.
  const blocks = forms.map((data) => join(u32(data.length + 68), u16(68), Buffer.alloc(62), data));
  const places = blocks.map((_, index) => join(...blocks.slice(0, index)).length);
  const form = (place) => [
    run("\x13", SPECIAL),
    run(" FORM "),
    run("\x01", [...SPECIAL, ...change(0x0806, 1), ...change(0x6a03, ...u32(place))]),
    run("\x14", SPECIAL),
    run("\x15", SPECIAL),
  ];
  const main = [...places, 1e6].map((place, index) => paragraph([`${index + 1}: `, ...form(place)]));
  const others = { Data: join(...blocks) };
  assert.deepEqual(await contentOf(t, makeDocument({ main, others })), [
    "1: ☒",
    "2: ☐",
    "3: ☒",
    "4: Cash €",
    "5: Card",
    ...["6: ", "7: ", "8: ", "9: ", "10: "],
  ]);
});

// The lines of the formats. `tables` are more parts of the file, as in makeDocument.
async function formatsOf(t, main, more = {}) {
  const lines = await contentOf(t, makeDocument({ main, ...more }));
  const start = lines.indexOf("== Formats");
  return start < 0 ? [] : lines.slice(start + 1);
}

test("shows the formats that are not in a style", async (t) => {
  // The first one is the one of the document.
  const fonts = join(
    u16(2, 0),
    ...["Sea", "Sun"].flatMap((name) => [[47], Buffer.alloc(39), Buffer.from(`${name}\0`, "utf16le")]),
  );
  const main = [
    paragraph("Contract", { format: change(0x2461, 1) }),
    paragraph(["Due in ", run("14 days", change(0x0835, 1)), "."]),
    paragraph(run("Big and red", [...change(0x4a43, 28, 0), ...change(0x6870, 255, 0, 0, 0)])),
    paragraph(run("Old red", change(0x2a42, 6))),
    paragraph(run("Another font", [...change(0x4a4f, 1, 0), ...change(0x4a51, 1, 0)])),
    paragraph("Moved", {
      format: [
        ...change(0x845e, ...u16(720)),
        ...change(0x8460, ...u16(0x10000 - 360)),
        ...change(0xc60d, 8, 0, 2, ...u16(720, 1440), 0, 0),
      ],
    }),
    paragraph("Cell", { format: IN_TABLE, end: "\x07" }),
  ];
  assert.deepEqual(await formatsOf(t, main, { tables: { 15: fonts } }), [
    '"Contract": align center',
    '"14 days" in "Due in 14 days.": bold',
    '"Big and red" to "Old red": color FF0000',
    '"Big and red": 14 pt',
    '"Another font": font Sun',
    '"Moved": indent left 36 pt, hanging 18 pt, tab at 36 pt and 72 pt',
  ]);
});

test("compares the formats with the ones of the style", async (t) => {
  const styled = (text, bytes) => paragraph(run(text, bytes), { style: 6 });
  const main = [
    styled("as the style", change(0x0835, 1)),
    styled("also", change(0x0835, 0x80)),
    paragraph("the same", { style: 6, format: change(0x2461, 1) }),
    styled("the opposite", change(0x0835, 0x81)),
    styled("without it", change(0x0835, 0)),
  ];
  assert.deepEqual(await formatsOf(t, main), [
    '"as the style" to "without it": style S',
    '"the opposite" to "without it": not bold',
  ]);
});

test("does not show the formats that change nothing", async (t) => {
  const plain = [paragraph("One two three")];
  // The numbers of the times it was saved, the language, no spelling, and the text in more parts.
  const noise = [...change(0x6815, 1, 2, 3, 4), ...change(0x486d, 9, 4), ...change(0x0875, 1)];
  const saved = [
    paragraph([run("One", noise), run(" ", change(0x0835, 1)), run("two three", change(0x6816, 4, 3, 2, 1))], {
      format: change(0x6467, 1, 2, 3, 4),
    }),
  ];
  assert.deepEqual(await formatsOf(t, plain), []);
  assert.deepEqual(await formatsOf(t, saved), []);
});

test("shows the size and margins of the pages", async (t) => {
  // The formats of the pages are where the text of a header would be, as nothing else is there.
  const page = (...sizes) => sizes.flatMap(([code, size]) => change(code, ...u16(size)));
  const header = page(
    [0xb01f, 11_906],
    [0xb020, 16_838],
    [0x9023, 1440],
    [0x9024, 1440],
    [0xb021, 1440],
    [0xb022, 1440],
  );
  const bytes = makeDocument({
    main: [paragraph("Hi")],
    tables: { 6: join(u32(0, 3), u16(0), u32(600), Buffer.alloc(6)) },
  });
  const at = bytes.indexOf(Buffer.from([0xec, 0xa5]));
  join(u16(header.length), header).copy(bytes, at + 600);
  assert.deepEqual((await contentOf(t, bytes)).slice(1), [
    "",
    "== Formats",
    "Page: A4, margins 2.54 cm, header 1.27 cm, footer 1.27 cm",
  ]);
});

test("still shows the text when the formats are damaged", async (t) => {
  // The section is after the end of the file.
  const tables = { 6: join(u32(0, 3), u16(0), u32(50_000_000), Buffer.alloc(6)) };
  assert.deepEqual(await contentOf(t, makeDocument({ main: [paragraph("Hi")], tables })), [
    "Hi",
    "",
    "== Formats",
    "(not shown: they are damaged)",
  ]);
});

test("shows the properties and the parts", async (t) => {
  const others = { "\x05SummaryInformation": makeProperties({ 2: "Contract", 4: "Ann", 8: "Bob" }), Data: "abc" };
  const { text } = await convertBytes(t, makeDocument({ main: [paragraph("Hi")], others }));
  assert.match(text, /^Hi\n\n== Properties\nTitle: Contract\nAuthor: Ann\n\n== Parts\n/);
  assert.match(text, /\nData 3 bytes ba7816bf8f01cfea\n\(text and formats\) \d+ bytes [\da-f]{16}\n/);
});

test("says when one is encrypted, damaged or too old", async (t) => {
  const problemOf = async (bytes) => (await convertBytes(t, bytes)).problem;
  const main = [paragraph("Hi")];
  assert.equal(await problemOf(makeDocument({ main, flags: 0x100 })), "it is encrypted");
  assert.equal(await problemOf(makeDocument({ main, flags: 0x200 })), "1Table is missing");
  // Its text is in no piece, or in one that is after the end of the file.
  for (const pieces of [Buffer.from([3]), join([2], u32(16), u32(0, 3), u16(0), u32(500_000), u16(0))]) {
    assert.equal(await problemOf(makeDocument({ main, tables: { 33: pieces } })), "the document is damaged");
  }
  assert.equal(
    await problemOf(makeOle({ WordDocument: u16(0xa5dc, 104, 0, 0, 0, 0) })),
    "it is of a version of Word that is too old",
  );
});
