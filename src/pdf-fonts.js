import { Decoder } from "./encoding.js";
import { eachCharacter, readTables } from "./font-tables.js";
import { CFF_NAMES, DINGBAT_NAMES, DINGBATS, NAMES, STANDARD, SYMBOL, WIDTHS } from "./pdf-glyphs.js";
import { isDamage, Lexer } from "./pdf-objects.js";
import { Name, Stream, Text, Word } from "./pdf-values.js";

// For the letters that have a shape in the file and nothing that says which letter it is.
export const UNKNOWN = "\ufffd";

const BYTES = Buffer.from(Array.from({ length: 256 }, (_, code) => code));
const lettersOf = (encoding) => [...new Decoder(encoding).decode(BYTES)];
const ENCODINGS = { StandardEncoding: STANDARD, WinAnsiEncoding: lettersOf("windows-1252"), MacRomanEncoding: lettersOf("macintosh") };

// The encodings of Asian fonts that Node knows, by their names in a PDF.
const ASIAN = [
  [/(UTF16|UCS2)-[HV]$/, "utf-16be"], [/RKSJ-[HV]$/, "shift_jis"], [/^GBK2K/, "gb18030"], [/^(GBK|GB-EUC|GBpc)/, "gbk"],
  [/^(ETen|ETenms|B5pc)/, "big5"], [/^(KSC-EUC|KSCms-UHC|KSCpc)/, "euc-kr"], [/^EUC-[HV]$/, "euc-jp"],
];

// The letters that a name means, such as "eacute", "uni00E9" or "f_i".
function lettersOfName(name) {
  const base = name.split(".")[0];
  const known = NAMES.get(base);
  if (known) return known;
  const codes = /^uni((?:[\dA-F]{4})+)$/.exec(base)?.[1].match(/.{4}/g) ?? /^u([\dA-F]{4,6})$/.exec(base)?.slice(1);
  if (codes) return codes.map((code) => String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(code, 16)))).join("");
  if (!base.includes("_")) return undefined;
  const parts = base.split("_").map(lettersOfName);
  return parts.every(Boolean) ? parts.join("") : undefined;
}

// A font has codes(bytes), which yields the text and the width of each letter. The width is for a size of 1.
export function readFont(pdf, dict) {
  const map = pdf.find(dict, "ToUnicode");
  // This name says that the codes are the letters.
  const isIdentity = map instanceof Name && map.name.startsWith("Identity");
  const letters = map instanceof Stream ? readMap(pdf, map) : isIdentity ? { get: (code) => String.fromCharCode(code) } : undefined;
  return pdf.find(dict, "Subtype")?.name === "Type0" ? compositeFont(pdf, dict, letters) : simpleFont(pdf, dict, letters);
}

// Its codes have one byte.
function simpleFont(pdf, dict, letters) {
  const name = (pdf.find(dict, "BaseFont")?.name ?? "").replace(/^[A-Z]{6}\+/, "");
  const table = simpleTable(pdf, dict, name);
  const first = pdf.find(dict, "FirstChar") ?? 0;
  const missing = pdf.find(dict, "FontDescriptor", "MissingWidth") ?? 0;
  const widths = pdf.find(dict, "Widths");
  const usual = usualWidths(name);
  // The fonts of type 3 have a scale of their own.
  const scale = Math.abs(pdf.find(dict, "FontMatrix", 0) || pdf.find(dict, "FontMatrix", 1) || 0.001);
  return {
    isVertical: false,
    *codes(bytes) {
      for (const code of bytes) {
        const width = Array.isArray(widths) ? (pdf.get(widths[code - first]) ?? missing) * scale : usual(code);
        yield { text: letters?.get(code) ?? table[code] ?? UNKNOWN, width: Number(width) || 0, isSpace: code === 32 };
      }
    },
  };
}

function simpleTable(pdf, dict, name) {
  const encoding = pdf.find(dict, "Encoding");
  const isDingbats = /Dingbats/i.test(name);
  const base = ENCODINGS[encoding instanceof Name ? encoding.name : pdf.find(encoding, "BaseEncoding")?.name];
  const table = [...(base ?? (/^Symbol/.test(name) ? SYMBOL : isDingbats ? DINGBATS : ownTable(pdf, dict)))];
  let code = 0;
  for (const item of pdf.list(encoding, "Differences")) {
    if (typeof item === "number") code = item;
    else if (item instanceof Name) table[code] = (isDingbats ? DINGBAT_NAMES.get(item.name) : undefined) ?? lettersOfName(item.name) ?? letterOfTex(item.name, code), code++;
  }
  return table;
}

// The fonts of dots that TeX makes call each letter "a" and its code, which for these is the one of ASCII.
const letterOfTex = (name, code) => (name === `a${code}` && /[\w!()*+,./:;=?@[\]-]/.test(String.fromCharCode(code)) ? String.fromCharCode(code) : undefined);

// What the codes mean if the PDF does not say it: the program of the font can.
function ownTable(pdf, dict) {
  const descriptor = pdf.find(dict, "FontDescriptor");
  const type1 = pdf.find(descriptor, "FontFile");
  if (type1 instanceof Stream) {
    const program = unpackFont(pdf, type1).toString("latin1").split("eexec")[0];
    const table = [];
    for (const [, code, name] of program.matchAll(/dup\s+(\d{1,3})\s*\/(\S+)\s+put/g)) table[code] = lettersOfName(name);
    if (table.length > 0) return table;
    if (/\/Encoding\s+StandardEncoding/.test(program)) return STANDARD;
  }
  const compact = pdf.find(descriptor, "FontFile3");
  if (compact instanceof Stream) {
    const names = compactNames(unpackFont(pdf, compact));
    if (names) return names.map((name) => name && lettersOfName(name));
  }
  const glyphs = pdf.find(descriptor, "FontFile2") && lettersOfCodes(pdf, descriptor);
  if (glyphs?.length > 0) return glyphs;
  // The codes of a font of symbols can be anything.
  const isEmbedded = ["FontFile", "FontFile2", "FontFile3"].some((key) => pdf.find(descriptor, key));
  const isSymbols = (pdf.find(descriptor, "Flags") & 4) !== 0;
  if (pdf.find(dict, "Subtype")?.name === "Type3" || (isEmbedded && isSymbols)) return [];
  return STANDARD;
}

// The name of the glyph of each code in a CFF font, or undefined if it uses numbers or is damaged.
function compactNames(bytes) {
  // A list of parts, after how many there are and where each one ends.
  const readParts = (at) => {
    const count = bytes.readUInt16BE(at);
    if (count === 0) return { parts: [], end: at + 2 };
    const size = bytes.readUInt8(at + 2);
    const start = at + 2 + (count + 1) * size;
    const places = Array.from({ length: count + 1 }, (_, index) => start + bytes.readUIntBE(at + 3 + index * size, size));
    return { parts: places.slice(1).map((end, index) => bytes.subarray(places[index], end)), end: places.at(-1) };
  };
  try {
    const { end } = readParts(bytes.readUInt8(2));
    const top = readParts(end);
    const texts = readParts(top.end).parts;
    const { glyphs, names, codes, isNumbered } = readTop(top.parts[0]);
    const count = bytes.readUInt16BE(glyphs);
    // Below 3 they are lists of the standard, and not places.
    if (isNumbered || names < 3) return undefined;

    const nameOf = (id) => CFF_NAMES[id] ?? texts[id - CFF_NAMES.length]?.toString("latin1");
    const found = [".notdef"];
    const format = bytes.readUInt8(names);
    for (let at = names + 1; found.length < count; ) {
      const id = bytes.readUInt16BE(at);
      const more = format === 0 ? 0 : bytes.readUIntBE(at + 2, format);
      at += 2 + format;
      for (let next = id; next <= id + more && found.length < count; next++) found.push(nameOf(next));
    }
    if (codes < 2) return undefined;

    const table = [];
    const kind = bytes.readUInt8(codes);
    const total = bytes.readUInt8(codes + 1);
    let at = codes + 2;
    for (let index = 0, glyph = 1; index < total; index++) {
      const code = bytes.readUInt8(at++);
      const more = kind & 1 ? bytes.readUInt8(at++) : 0;
      for (let next = code; next <= code + more; next++) table[next] = found[glyph++];
    }
    if (kind & 0x80) for (let left = bytes.readUInt8(at++); left > 0; left--, at += 3) table[bytes.readUInt8(at)] = nameOf(bytes.readUInt16BE(at + 1));
    return table;
  } catch (error) {
    if (!isDamage(error) && !(error instanceof TypeError)) throw error;
    return undefined;
  }
}

// Where the glyphs, their names and their codes are.
function readTop(bytes) {
  const found = { glyphs: 0, names: 0, codes: 0, isNumbered: false };
  const keys = { 15: "names", 16: "codes", 17: "glyphs" };
  let values = [];
  for (let at = 0; at < bytes.length; ) {
    const byte = bytes[at++];
    if (byte < 22) {
      if (byte === 12 && bytes[at++] === 30) found.isNumbered = true;
      else if (keys[byte]) found[keys[byte]] = values.at(-1);
      values = [];
    } else if (byte === 28) values.push(bytes.readInt16BE((at += 2) - 2));
    else if (byte === 29) values.push(bytes.readInt32BE((at += 4) - 4));
    else if (byte === 30) {
      // A number with decimals, which ends in the byte where one of the halves is 15.
      while (at < bytes.length && (bytes[at] & 15) !== 15 && bytes[at] >> 4 !== 15) at++;
      at++;
      values.push(0);
    } else if (byte < 247) values.push(byte - 139);
    else if (byte < 251) values.push((byte - 247) * 256 + bytes.readUInt8(at++) + 108);
    else values.push(-(byte - 251) * 256 - bytes.readUInt8(at++) - 108);
  }
  return found;
}

function unpackFont(pdf, stream) {
  try {
    return pdf.unpack(stream) ?? Buffer.alloc(0);
  } catch (error) {
    if (!isDamage(error)) throw error;
    return Buffer.alloc(0);
  }
}

// For the fonts that every reader has, and so the PDF can leave out how wide they are.
function usualWidths(name) {
  if (/courier|mono/i.test(name)) return () => 0.6;
  const isBold = /bold|black/i.test(name);
  const isItalic = /ital|obli/i.test(name);
  const isTimes = /times|serif|roman/i.test(name);
  const style = isTimes ? (isBold ? (isItalic ? "BoldItalic" : "Bold") : isItalic ? "Italic" : "Roman") : isBold ? "Bold" : "";
  const widths = WIDTHS[[isTimes ? "Times" : "Helvetica", style].filter(Boolean).join("-")];
  return (code) => (widths[code - 32] ?? 500) / 1000;
}

// Its codes can have several bytes, and each is the number of a glyph or a letter in an Asian encoding.
function compositeFont(pdf, dict, letters) {
  const child = pdf.find(dict, "DescendantFonts", 0);
  const encoding = pdf.find(dict, "Encoding");
  const name = encoding instanceof Name ? encoding.name : "";
  const own = encoding instanceof Stream ? readMap(pdf, encoding) : undefined;
  const page = ASIAN.find(([pattern]) => pattern.test(name))?.[1];
  const decoder = page && new TextDecoder(page);
  const widths = readWidths(pdf, child);
  const normal = pdf.find(child, "DW") ?? 1000;
  let glyphs;
  const fromFont = (glyph) => (glyphs ??= lettersOfGlyphs(pdf, child)).get(glyph);

  const sizeAt = (bytes, at) => {
    if (own) return own.sizeAt(bytes, at);
    if (page === "utf-16be") return bytes[at] >= 0xd8 && bytes[at] <= 0xdb ? 4 : 2;
    // Half of the letters of one byte in Japanese are above the ones of ASCII.
    return page && (bytes[at] < 0x80 || (page === "shift_jis" && bytes[at] >= 0xa0 && bytes[at] < 0xe0)) ? 1 : 2;
  };
  return {
    isVertical: /-V$/.test(name) || Boolean(own?.isVertical),
    *codes(bytes) {
      for (let at = 0; at < bytes.length; ) {
        const part = bytes.subarray(at, at + sizeAt(bytes, at));
        at += part.length;
        const code = numberOf(part);
        const glyph = own ? own.glyphOf(code) : code;
        const width = page ? (part.length === 1 ? 500 : normal) : (widths.get(glyph) ?? normal);
        const text = letters?.get(code) ?? decoder?.decode(part) ?? fromFont(glyph) ?? UNKNOWN;
        yield { text, width: Number(width) / 1000 || 0, isSpace: part.length === 1 && code === 32 };
      }
    },
  };
}

// "1 [500 600]" is the width of 1 and 2, and "3 9 500" the one of all from 3 to 9.
function readWidths(pdf, font) {
  const widths = new Map();
  const list = pdf.list(font, "W");
  for (let at = 0; at + 1 < list.length; ) {
    const [first, second, width] = list.slice(at, at + 3);
    if (Array.isArray(second)) {
      second.forEach((item, index) => widths.set(first + index, pdf.get(item)));
      at += 2;
    } else {
      for (let glyph = first; glyph <= Math.min(second, 0xffff); glyph++) widths.set(glyph, width);
      at += 3;
    }
  }
  return widths;
}

const WITH_LETTERS = ["3/10", "0/6", "0/4", "3/1", "0/3", "0/2", "0/1", "0/0"];

// The letter of each glyph of a TrueType font, which has a list of the glyph of each letter.
function lettersOfGlyphs(pdf, font) {
  const found = new Map();
  eachGlyph(pdf, pdf.find(font, "FontDescriptor", "FontFile2"), WITH_LETTERS, (code, glyph) => {
    if (!found.has(glyph)) found.set(glyph, String.fromCodePoint(code));
  });
  const map = pdf.find(font, "CIDToGIDMap");
  if (!(map instanceof Stream)) return found;
  const places = unpackFont(pdf, map);
  const moved = new Map();
  for (let at = 0; at + 1 < places.length; at += 2) {
    const text = found.get(places.readUInt16BE(at));
    if (text) moved.set(at / 2, text);
  }
  return moved;
}

// The same for the codes of one byte, which have their own list of glyphs.
function lettersOfCodes(pdf, descriptor) {
  const letters = lettersOfGlyphs(pdf, new Map([["FontDescriptor", descriptor]]));
  const table = [];
  if (letters.size === 0) return table;
  eachGlyph(pdf, pdf.find(descriptor, "FontFile2"), ["3/0", "1/0"], (code, glyph) => {
    // Fonts of symbols have them after 0xF000.
    table[code & 0xff] ??= letters.get(glyph);
  });
  return table;
}

function eachGlyph(pdf, stream, lists, action) {
  if (!(stream instanceof Stream)) return;
  const add = (first, last, glyph) => {
    for (let code = first; code <= Math.min(last, first + 0xffff, 0x10ffff); code++) action(code, glyph + code - first);
  };
  try {
    const table = readTables(unpackFont(pdf, stream), 0).get("cmap")?.content;
    if (table) eachCharacter(table, add, lists);
  } catch (error) {
    // The font can still have the shapes of the letters.
    if (!isDamage(error)) throw error;
  }
}

const numberOf = (bytes) => bytes.reduce((sum, byte) => sum * 256 + byte, 0);

// Letters of two bytes with the first one first. Some programs write only one byte.
function lettersOfBytes(bytes) {
  if (bytes.length === 1) return String.fromCharCode(bytes[0]);
  return Buffer.from(bytes.subarray(0, bytes.length & ~1)).swap16().toString("utf16le");
}

// A list in the language of PostScript that says what each code means: letters, or the number of a glyph.
function readMap(pdf, stream) {
  const letters = new Map();
  const letterRanges = [];
  const glyphRanges = [];
  const sizes = [];
  let isVertical = false;
  const each = (items, size, action) => {
    for (let at = 0; at + size <= items.length; at += size) {
      if (items[at] instanceof Text) action(...items.slice(at, at + size));
    }
  };
  const actions = {
    endbfchar: (items) => each(items, 2, (code, to) => letters.set(numberOf(code.bytes), textOf(to))),
    endbfrange: (items) => each(items, 3, (from, to, first) => to instanceof Text && letterRanges.push([numberOf(from.bytes), numberOf(to.bytes), first])),
    endcodespacerange: (items) => each(items, 2, (from, to) => to instanceof Text && sizes.push([from.bytes, to.bytes])),
    endcidrange: (items) => each(items, 3, (from, to, first) => to instanceof Text && glyphRanges.push([numberOf(from.bytes), numberOf(to.bytes), first])),
    endcidchar: (items) => each(items, 2, (code, first) => glyphRanges.push([numberOf(code.bytes), numberOf(code.bytes), first])),
    def: (items) => {
      if (items.at(-2)?.name === "WMode") isVertical = items.at(-1) === 1;
    },
  };
  const lexer = new Lexer(unpackFont(pdf, stream));
  let items = [];
  for (let item = lexer.read(); item !== undefined; item = lexer.read()) {
    if (!(item instanceof Word)) {
      items.push(item);
      continue;
    }
    if (Object.hasOwn(actions, item.word)) actions[item.word](items);
    items = [];
  }
  // Some lists have ranges that are too long, and then the right ones.
  const rangeOf = (ranges, code) => ranges.findLast(([from, to]) => code >= from && code <= to);
  return {
    isVertical,
    // The letters of a code, or undefined.
    get(code) {
      if (letters.has(code)) return letters.get(code) || undefined;
      const [from, , first] = rangeOf(letterRanges, code) ?? [];
      const text = Array.isArray(first) ? textOf(first[code - from]) : nextLetters(textOf(first), code - from);
      letters.set(code, text);
      return text || undefined;
    },
    sizeAt(bytes, at) {
      const isIn = ([low, high]) => low.every((byte, index) => bytes[at + index] >= byte && bytes[at + index] <= high[index]);
      return (sizes.find(isIn) ?? sizes[0])?.[0].length || 2;
    },
    glyphOf(code) {
      const range = rangeOf(glyphRanges, code);
      return range ? range[2] + code - range[0] : code;
    },
  };
}

const textOf = (value) => (value instanceof Text ? lettersOfBytes(value.bytes) : value instanceof Name ? lettersOfName(value.name) : undefined);
// In a range, only the last letter changes.
const nextLetters = (text, count) => text && text.slice(0, -1) + String.fromCharCode((text.charCodeAt(text.length - 1) + count) & 0xffff);
