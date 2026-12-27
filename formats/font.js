import { brotliDecompressSync, inflateSync } from "node:zlib";
import { checksum } from "../src/checksum.js";
import { damaged, eachCharacter, readTables, slice } from "../src/font-tables.js";
import { LIMITS, Unreadable } from "../src/limits.js";

const KINDS = ["\0\x01\0\0", "OTTO", "true", "ttcf", "wOFF", "wOF2"];
// Tables that WOFF2 names with a number, in this order.
const KNOWN = `cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH
  PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar
  fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill`
  .split(/\s+/)
  .map((tag) => tag.replace("_", " "));

const NAMES = [
  "Copyright",
  "Family",
  "Style",
  "Identifier",
  "Full name",
  "Version",
  "PostScript name",
  "Trademark",
  "Manufacturer",
  "Designer",
  "Description",
  "Vendor URL",
  "Designer URL",
  "License",
  "License URL",
  undefined,
  "Typographic family",
  "Typographic style",
  "Compatible name",
  "Sample text",
];
export default {
  id: "font",
  title: "Font",
  extensions: ["ttf", "otf", "ttc", "otc", "woff", "woff2"],

  matches({ bytes }) {
    const kind = KINDS.indexOf(bytes.toString("latin1", 0, 4));
    // The first one is only a number, so check the name of the first table too.
    return (
      bytes.length >= 28 && (kind > 0 || (kind === 0 && /^[\x20-\x7e]{4}$/.test(bytes.toString("latin1", 12, 16))))
    );
  },

  *lines({ bytes }) {
    try {
      for (const tables of readFonts(bytes)) yield* fontLines(tables);
      const extra = { wOFF: 24, wOF2: 28 }[bytes.toString("latin1", 0, 4)];
      if (extra === undefined) return;
      for (const [label, at] of [
        ["Metadata", extra],
        ["Private data", extra + 12],
      ]) {
        const [offset, length] = [bytes.readUInt32BE(at), bytes.readUInt32BE(at + 4)];
        if (length > 0) yield `${label}: ${checksum(slice(bytes, offset, length))}`;
      }
    } catch (error) {
      if (error instanceof RangeError) throw damaged();
      throw error;
    }
  },
};

// Yields the tables of each font as a map from its tag to { content, packed }.
function* readFonts(bytes) {
  const kind = bytes.toString("latin1", 0, 4);
  if (kind === "wOFF") yield readWoff(bytes);
  else if (kind === "wOF2") yield readWoff2(bytes);
  else if (kind === "ttcf") {
    const count = bytes.readUInt32BE(8);
    if (count > LIMITS.zipEntries) throw damaged();
    for (let index = 0; index < count; index++) yield readTables(bytes, bytes.readUInt32BE(12 + index * 4));
  } else yield readTables(bytes, 0);
}

function readWoff(bytes) {
  const tables = new Map();
  const count = bytes.readUInt16BE(12);
  let left = LIMITS.unpackedBytes;
  for (let at = 44; at < 44 + count * 20; at += 20) {
    const size = bytes.readUInt32BE(at + 12);
    const packed = slice(bytes, bytes.readUInt32BE(at + 4), bytes.readUInt32BE(at + 8));
    left -= size;
    const content = packed.length < size ? unpack(inflateSync, packed, size, left) : packed;
    tables.set(bytes.toString("latin1", at, at + 4), { content });
  }
  return tables;
}

function readWoff2(bytes) {
  if (bytes.toString("latin1", 4, 8) === "ttcf")
    throw new Unreadable("it has several fonts in WOFF2, which is not supported");
  const { entries, end } = readWoff2Entries(bytes);
  const total = entries.reduce((sum, { size }) => sum + size, 0);
  const packedContent = slice(bytes, end, bytes.readUInt32BE(20));
  const content = unpack(brotliDecompressSync, packedContent, total, LIMITS.unpackedBytes - total);
  const tables = new Map();
  let from = 0;
  for (const { tag, packed, size } of entries) {
    tables.set(tag, { content: slice(content, from, size), packed });
    from += size;
  }
  return tables;
}

// The name and the size of each table, and where the list of them ends.
function readWoff2Entries(bytes) {
  const entries = [];
  const count = bytes.readUInt16BE(12);
  let at = 48;
  const length = () => {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      const byte = bytes.readUInt8(at++);
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) return value;
    }
    throw damaged();
  };
  for (let index = 0; index < count; index++) {
    const flags = bytes.readUInt8(at++);
    let tag = KNOWN[flags & 0x3f];
    if (!tag) {
      tag = bytes.toString("latin1", at, at + 4);
      at += 4;
    }
    // For these two, 3 means that they are as they were. For the others, 0.
    const packed = flags >> 6 !== (tag === "glyf" || tag === "loca" ? 3 : 0);
    const size = length();
    entries.push({ tag, packed, size: packed ? length() : size });
  }
  return { entries, end: at };
}

function unpack(method, packed, size, left) {
  if (left < 0) throw new Unreadable("its content is too large once unpacked");
  let content;
  try {
    content = method(packed, { maxOutputLength: Math.max(size, 1) });
  } catch {
    throw damaged();
  }
  if (content.length !== size) throw damaged();
  return content;
}

function* fontLines(tables) {
  const table = (tag) => (tables.get(tag)?.packed ? undefined : tables.get(tag)?.content);
  const names = table("name") ? readNames(table("name")) : [];
  const title = names.find(([label]) => label === "Full name")?.[1] ?? "without a name";
  yield `== Font: ${title}`;
  for (const [label, text] of names) yield `${label}: ${text}`;

  const [head, sizes, style, axes] = [table("head"), table("maxp"), table("OS/2"), table("fvar")];
  if (head) {
    yield `Revision: ${fixed(head, 4)}`;
    yield `Units per em: ${head.readUInt16BE(18)}`;
  }
  if (sizes) yield `Glyphs: ${sizes.readUInt16BE(4)}`;
  if (style) yield `Weight: ${style.readUInt16BE(4)}, width: ${style.readUInt16BE(6)}`;
  if (axes) {
    const [start, count, size] = [axes.readUInt16BE(4), axes.readUInt16BE(8), axes.readUInt16BE(10)];
    for (let index = 0, at = start; index < count; index++, at += size) {
      const [least, usual, most] = [4, 8, 12].map((from) => fixed(axes, at + from));
      yield `Axis ${axes.toString("latin1", at, at + 4)}: ${least} to ${most}, normally ${usual}`;
    }
  }
  if (table("cmap")) yield* characterLines(readCharacters(table("cmap")));

  yield "";
  yield "== Tables";
  for (const tag of [...tables.keys()].sort()) {
    const { content, packed } = tables.get(tag);
    yield `${tag.trimEnd()} ${checksum(content)}${packed ? " in the short form of WOFF2" : ""}`;
  }
}

// A number with 16 bits after the point.
const fixed = (bytes, at) => String(Number((bytes.readInt32BE(at) / 65536).toFixed(4)));

function readNames(bytes) {
  const names = new Map();
  const count = bytes.readUInt16BE(2);
  const texts = bytes.readUInt16BE(4);
  const records = [];
  for (let at = 6; at < 6 + count * 12; at += 12) {
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((from) =>
      bytes.readUInt16BE(at + from),
    );
    const isMac = platform === 1;
    // Old Macs have an encoding for each group of languages. Those are only in the checksum of the table.
    if (isMac && (encoding !== 0 || language !== 0)) continue;
    const content = slice(bytes, texts + offset, length);
    const text = new TextDecoder(isMac ? "macintosh" : "utf-16be", { ignoreBOM: true }).decode(content);
    const isEnglish = platform < 2 || language === 0x409;
    const where = isEnglish ? "" : ` (language 0x${language.toString(16).padStart(4, "0")})`;
    records.push({ id, label: `${NAMES[id] ?? `Name ${id}`}${where}`, text });
  }
  records.sort((a, b) => a.id - b.id);
  // The same text is often there twice, for Mac and for Windows.
  for (const { label, text } of records) names.set(`${label}\0${text}`, [label, text]);
  return [...names.values()];
}

function* characterLines(ranges) {
  const code = (value) => `U+${value.toString(16).toUpperCase().padStart(4, "0")}`;
  yield `Characters: ${ranges.reduce((sum, [first, last]) => sum + last - first + 1, 0)}`;
  for (const [first, last] of ranges) yield first === last ? code(first) : `${code(first)} to ${code(last)}`;
}

// The characters that have a glyph, as a list of [first, last].
function readCharacters(bytes) {
  const ranges = [];
  eachCharacter(bytes, (first, last) => {
    if (last > 0x10ffff) throw damaged();
    if (ranges.at(-1)?.[1] === first - 1) ranges.at(-1)[1] = last;
    else ranges.push([first, last]);
  });
  return ranges;
}
