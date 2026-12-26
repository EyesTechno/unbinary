import { brotliDecompressSync, inflateSync } from "node:zlib";
import { sha256 } from "../src/checksum.js";
import { LIMITS, Unreadable } from "../src/limits.js";

const KINDS = ["\0\x01\0\0", "OTTO", "true", "ttcf", "wOFF", "wOF2"];
// Tables that WOFF2 names with a number, in this order.
const KNOWN = `cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp hdmx kern LTSH
  PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG_ sbix acnt avar bdat bloc bsln cvar
  fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill`
  .split(/\s+/)
  .map((tag) => tag.replace("_", " "));

const NAMES = [
  "Copyright", "Family", "Style", "Identifier", "Full name", "Version", "PostScript name", "Trademark", "Manufacturer",
  "Designer", "Description", "Vendor URL", "Designer URL", "License", "License URL", undefined, "Typographic family",
  "Typographic style", "Compatible name", "Sample text",
];
// Which list of characters to use if there are several, by platform and encoding. The first ones have the most.
const CHARACTER_LISTS = ["3/10", "0/6", "0/4", "3/1", "0/3", "0/2", "0/1", "0/0", "3/0"];

export default {
  id: "font",
  title: "Font",
  extensions: ["ttf", "otf", "ttc", "otc", "woff", "woff2"],

  matches({ bytes }) {
    const kind = KINDS.indexOf(bytes.toString("latin1", 0, 4));
    // The first one is only a number, so check the name of the first table too.
    return bytes.length >= 28 && (kind > 0 || (kind === 0 && /^[\x20-\x7e]{4}$/.test(bytes.toString("latin1", 12, 16))));
  },

  *lines({ bytes }) {
    try {
      for (const tables of readFonts(bytes)) yield* fontLines(tables);
      const extra = { wOFF: 24, wOF2: 28 }[bytes.toString("latin1", 0, 4)];
      if (extra === undefined) return;
      for (const [label, at] of [["Metadata", extra], ["Private data", extra + 12]]) {
        const [offset, length] = [bytes.readUInt32BE(at), bytes.readUInt32BE(at + 4)];
        if (length > 0) yield `${label}: ${checksum(slice(bytes, offset, length))}`;
      }
    } catch (error) {
      if (error instanceof RangeError) throw damaged();
      throw error;
    }
  },
};

const checksum = (content) => `${content.length} bytes ${sha256(content).slice(0, 16)}`;

function slice(bytes, offset, length) {
  if (offset + length > bytes.length) throw damaged();
  return bytes.subarray(offset, offset + length);
}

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

function readTables(bytes, start) {
  const tables = new Map();
  const count = bytes.readUInt16BE(start + 4);
  for (let at = start + 12; at < start + 12 + count * 16; at += 16) {
    const content = slice(bytes, bytes.readUInt32BE(at + 8), bytes.readUInt32BE(at + 12));
    tables.set(bytes.toString("latin1", at, at + 4), { content });
  }
  return tables;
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
  if (bytes.toString("latin1", 4, 8) === "ttcf") throw new Unreadable("it has several fonts in WOFF2, which is not supported");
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
  const total = entries.reduce((sum, { size }) => sum + size, 0);
  const content = unpack(brotliDecompressSync, slice(bytes, at, bytes.readUInt32BE(20)), total, LIMITS.unpackedBytes - total);
  const tables = new Map();
  let from = 0;
  for (const { tag, packed, size } of entries) {
    tables.set(tag, { content: slice(content, from, size), packed });
    from += size;
  }
  return tables;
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
    const [platform, encoding, language, id, length, offset] = [0, 2, 4, 6, 8, 10].map((from) => bytes.readUInt16BE(at + from));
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
  const lists = new Map();
  const count = bytes.readUInt16BE(2);
  for (let at = 4; at < 4 + count * 8; at += 8) {
    lists.set(`${bytes.readUInt16BE(at)}/${bytes.readUInt16BE(at + 2)}`, bytes.readUInt32BE(at + 4));
  }
  const best = CHARACTER_LISTS.find((name) => lists.has(name));
  if (!best) return [];
  const ranges = [];
  const add = (first, last) => {
    if (last > 0x10ffff) throw damaged();
    if (ranges.at(-1)?.[1] === first - 1) ranges.at(-1)[1] = last;
    else ranges.push([first, last]);
  };
  readList(bytes.subarray(lists.get(best)), add);
  return ranges;
}

function readList(list, add) {
  const format = list.readUInt16BE(0);
  if (format === 0) {
    for (let code = 0; code < 256; code++) if (list.readUInt8(6 + code) !== 0) add(code, code);
  } else if (format === 4) readSegments(list, add);
  else if (format === 6) {
    const [first, count] = [list.readUInt16BE(6), list.readUInt16BE(8)];
    for (let index = 0; index < count; index++) {
      if (list.readUInt16BE(10 + index * 2) !== 0) add(first + index, first + index);
    }
  } else if (format === 12 || format === 13) {
    const count = list.readUInt32BE(12);
    let previous = -1;
    for (let at = 16; at < 16 + count * 12; at += 12) {
      const [first, last, glyph] = [list.readUInt32BE(at), list.readUInt32BE(at + 4), list.readUInt32BE(at + 8)];
      if (first <= previous || last < first) throw damaged();
      previous = last;
      // The first glyph is the box for characters that are missing.
      if (glyph !== 0) add(first, last);
      else if (format === 12 && last > first) add(first + 1, last);
    }
  } else throw new Unreadable(`its list of characters is of type ${format}, which is not supported`);
}

function readSegments(list, add) {
  const size = list.readUInt16BE(6);
  let previous = -1;
  for (let at = 14; at < 14 + size; at += 2) {
    const last = list.readUInt16BE(at);
    const first = list.readUInt16BE(at + size + 2);
    const change = list.readUInt16BE(at + size * 2 + 2);
    const place = at + size * 3 + 2;
    const offset = list.readUInt16BE(place);
    if (first > last) continue;
    if (first <= previous) throw damaged();
    previous = last;
    for (let code = first; code <= last && code < 0xffff; code++) {
      const from = place + offset + (code - first) * 2;
      let glyph = offset === 0 || offset === 0xffff ? code : from + 2 <= list.length ? list.readUInt16BE(from) : 0;
      if (offset === 0 || glyph !== 0) glyph = (glyph + change) & 0xffff;
      if (glyph !== 0) add(code, code);
    }
  }
}

const damaged = () => new Unreadable("the font is damaged");
