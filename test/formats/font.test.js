import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { brotliCompressSync, deflateSync } from "node:zlib";
import { contentOf, convertBytes } from "../helpers.js";

const short = (content) => `${content.length} bytes ${createHash("sha256").update(content).digest("hex").slice(0, 16)}`;
const u16 = (...values) => Buffer.from(values.flatMap((value) => [(value >> 8) & 255, value & 255]));
const u32 = (...values) => Buffer.concat(values.map((value) => u16(Math.floor(value / 65536), value & 0xffff)));
const utf16 = (text) => Buffer.from(text, "utf16le").swap16();

// Names from [platform, encoding, language, id, bytes].
function nameTable(...records) {
  let at = 0;
  const entries = records.map(([platform, encoding, language, id, text]) => {
    const entry = u16(platform, encoding, language, id, text.length, at);
    at += text.length;
    return entry;
  });
  return Buffer.concat([
    u16(0, records.length, 6 + records.length * 12),
    ...entries,
    ...records.map((record) => record[4]),
  ]);
}

// "A" to "C", and "x" and "z" through a list of glyphs, where "y" has none.
const SEGMENTS = Buffer.concat([
  u16(4, 0, 0, 6, 0, 0, 0),
  u16(0x43, 0x7a, 0xffff, 0, 0x41, 0x78, 0xffff),
  u16(-0x40, 0, 1, 0, 4, 0),
  u16(5, 0, 6),
]);
const WIDE = Buffer.concat([u16(12, 0), u32(40, 0, 2, 0x41, 0x43, 1, 0x1f600, 0x1f600, 9)]);
const list = (platform, encoding, content) => Buffer.concat([u16(0, 1, platform, encoding), u32(12), content]);

const head = Buffer.alloc(54);
head.writeInt32BE(0x18000, 4);
head.writeUInt16BE(1000, 18);
const TABLES = {
  "OS/2": u16(4, 0, 700, 5),
  cmap: list(3, 1, SEGMENTS),
  fvar: Buffer.concat([
    u16(1, 0, 16, 2, 1, 20, 0, 0),
    Buffer.from("wght"),
    u32(100 * 65536, 400 * 65536, 900 * 65536),
    u16(0, 256),
  ]),
  "cvt ": Buffer.from("abcd"),
  head,
  maxp: u32(0x5000, 0x70000),
  name: nameTable(
    [1, 0, 0, 1, Buffer.from("Caf\x8e", "latin1")],
    [1, 0, 5, 1, Buffer.from("Hidden")],
    [3, 1, 0x409, 4, utf16("Café Bold")],
    [3, 1, 0x409, 1, utf16("Café")],
    [3, 1, 0xc0a, 2, utf16("Negrita")],
    [3, 1, 0x409, 300, utf16("Other")],
  ),
};

function font(tables, start = 0) {
  const entries = Object.entries(tables);
  let at = start + 12 + entries.length * 16;
  const directory = entries.map(([tag, content]) => {
    const entry = Buffer.concat([Buffer.from(tag), u32(0, at, content.length)]);
    at += content.length;
    return entry;
  });
  return Buffer.concat([
    u32(0x10000),
    u16(entries.length, 0, 0, 0),
    ...directory,
    ...entries.map(([, content]) => content),
  ]);
}

const DETAILS = [
  "== Font: Café Bold",
  "Family: Café",
  "Style (language 0x0c0a): Negrita",
  "Full name: Café Bold",
  "Name 300: Other",
  "Revision: 1.5",
  "Units per em: 1000",
  "Glyphs: 7",
  "Weight: 700, width: 5",
  "Axis wght: 100 to 900, normally 400",
  "Characters: 5",
  "U+0041 to U+0043",
  "U+0078",
  "U+007A",
];
const TABLE_LINES = [
  "",
  "== Tables",
  ...Object.keys(TABLES)
    .sort()
    .map((tag) => `${tag.trim()} ${short(TABLES[tag])}`),
];

test("shows the names, sizes, characters and tables", async (t) => {
  assert.deepEqual(await contentOf(t, font(TABLES)), [...DETAILS, ...TABLE_LINES]);
});

test("shows the same for WOFF", async (t) => {
  const entries = Object.entries(TABLES);
  let at = 44 + entries.length * 20;
  const parts = [];
  const directory = entries.map(([tag, content]) => {
    const packed = deflateSync(content);
    const part = packed.length < content.length ? packed : content;
    parts.push(part);
    at += part.length;
    return Buffer.concat([Buffer.from(tag), u32(at - part.length, part.length, content.length, 0)]);
  });
  const header = Buffer.concat([
    Buffer.from("wOFF"),
    u32(0x10000, 0),
    u16(entries.length, 0),
    u32(0, 0, at, 5, 5, 0, 0),
  ]);
  const file = Buffer.concat([header, ...directory, ...parts, Buffer.from("<xml>")]);
  assert.deepEqual(await contentOf(t, file), [...DETAILS, ...TABLE_LINES, `Metadata: ${short("<xml>")}`]);
});

test("shows the same for WOFF2, and which tables are in its short form", async (t) => {
  const size = (value) => (value < 128 ? [value] : [0x80 | (value >> 7), value & 127]);
  const tables = Object.entries(TABLES);
  const directory = tables.flatMap(([tag, content]) => [63, ...Buffer.from(tag), ...size(content.length)]);
  const packed = brotliCompressSync(Buffer.concat([...tables.map(([, content]) => content), Buffer.from("xyz")]));
  // "glyf" is number 10, had 200 bytes and now 3.
  const file = Buffer.concat([
    Buffer.from("wOF2"),
    u32(0x10000, 0),
    u16(tables.length + 1, 0),
    u32(0, packed.length, 0, 0, 0, 0, 0, 0),
    Buffer.from([...directory, 10, ...size(200), 3]),
    packed,
  ]);
  const lines = [...TABLE_LINES.slice(2), `glyf ${short("xyz")} in the short form of WOFF2`].sort();
  assert.deepEqual(await contentOf(t, file), [...DETAILS, "", "== Tables", ...lines]);
});

test("reads several fonts in a file, and every character", async (t) => {
  const one = { cmap: list(3, 10, WIDE) };
  const start = 20;
  const first = font(one, start);
  const file = Buffer.concat([
    Buffer.from("ttcf"),
    u32(0x10000, 2, start, start + first.length),
    first,
    font({ maxp: u32(0x5000, 0x20000) }, start + first.length),
  ]);
  assert.deepEqual(await contentOf(t, file), [
    "== Font: without a name",
    "Characters: 4",
    "U+0041 to U+0043",
    "U+1F600",
    "",
    "== Tables",
    `cmap ${short(one.cmap)}`,
    "== Font: without a name",
    "Glyphs: 2",
    "",
    "== Tables",
    `maxp ${short(u32(0x5000, 0x20000))}`,
  ]);
});

test("says when one is damaged", async (t) => {
  const endless = Buffer.concat([u16(12, 0), u32(40, 0, 0xffffffff, 0x41, 0x43, 1)]);
  const huge = Buffer.concat([u16(12, 0), u32(40, 0, 1, 0, 0xffffffff, 1)]);
  const files = [
    font(TABLES).subarray(0, 300),
    font({ cmap: list(3, 10, endless) }),
    font({ cmap: list(3, 10, huge) }),
    font({ head: u16(1, 2) }),
  ];
  for (const file of files) assert.equal((await convertBytes(t, file)).problem, "the font is damaged");
});
