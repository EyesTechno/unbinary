import { readGlyphNames } from "./compact-font.js";
import { Decoder } from "./encoding.js";
import { eachCharacter, readTables } from "./font-tables.js";
import { isDamage } from "./pdf-errors.js";
import { DINGBAT_NAMES, DINGBATS, STANDARD, SYMBOL, WIDTHS } from "./pdf-glyphs.js";
import { lettersOfName, letterOfTex } from "./pdf-letters.js";
import { numberOf, readMap } from "./pdf-maps.js";
import { Name, Stream } from "./pdf-values.js";

// For the letters that have a shape in the file and nothing that says which letter it is.
export const UNKNOWN = "\ufffd";

const BYTES = Buffer.from(Array.from({ length: 256 }, (_, code) => code));
const lettersOf = (encoding) => [...new Decoder(encoding).decode(BYTES)];
const ENCODINGS = {
  StandardEncoding: STANDARD,
  WinAnsiEncoding: lettersOf("windows-1252"),
  MacRomanEncoding: lettersOf("macintosh"),
};

// The encodings of Asian fonts that Node knows, by their names in a PDF.
const ASIAN = [
  [/(UTF16|UCS2)-[HV]$/, "utf-16be"],
  [/RKSJ-[HV]$/, "shift_jis"],
  [/^GBK2K/, "gb18030"],
  [/^(GBK|GB-EUC|GBpc)/, "gbk"],
  [/^(ETen|ETenms|B5pc)/, "big5"],
  [/^(KSC-EUC|KSCms-UHC|KSCpc)/, "euc-kr"],
  [/^EUC-[HV]$/, "euc-jp"],
];

// A font has codes(bytes), which yields the text and the width of each letter. The width is for a size of 1.
export function readFont(pdf, dict) {
  const letters = lettersIn(pdf, dict);
  const isComposite = pdf.find(dict, "Subtype")?.name === "Type0";
  return isComposite ? compositeFont(pdf, dict, letters) : simpleFont(pdf, dict, letters);
}

// The list of the letter of each code, if the PDF has one for this font.
function lettersIn(pdf, dict) {
  const map = pdf.find(dict, "ToUnicode");
  if (map instanceof Stream) return readMap(pdf, map);
  // This name says that the codes are the letters.
  const isIdentity = map instanceof Name && map.name.startsWith("Identity");
  return isIdentity ? { get: (code) => String.fromCharCode(code) } : undefined;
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
        const text = letters?.get(code) ?? table[code] ?? UNKNOWN;
        yield { text, width: Number(width) || 0, isSpace: code === 32 };
      }
    },
  };
}

function simpleTable(pdf, dict, name) {
  const encoding = pdf.find(dict, "Encoding");
  const isDingbats = DINGBATS_NAME.test(name);
  const base = encoding instanceof Name ? encoding.name : pdf.find(encoding, "BaseEncoding")?.name;
  const table = [...(ENCODINGS[base] ?? usualTable(name) ?? ownTable(pdf, dict))];
  // Each number says the code of the name after it, and the next names have the next codes.
  let code = 0;
  for (const item of pdf.list(encoding, "Differences")) {
    if (typeof item === "number") code = item;
    else if (item instanceof Name) {
      const special = isDingbats ? DINGBAT_NAMES.get(item.name) : undefined;
      table[code] = special ?? lettersOfName(item.name) ?? letterOfTex(item.name, code);
      code++;
    }
  }
  return table;
}

const DINGBATS_NAME = /Dingbats/i;

// The one of the two fonts of signs that every reader has.
function usualTable(name) {
  if (/^Symbol/.test(name)) return SYMBOL;
  return DINGBATS_NAME.test(name) ? DINGBATS : undefined;
}

// What the codes mean if the PDF does not say it: the program of the font can.
function ownTable(pdf, dict) {
  const descriptor = pdf.find(dict, "FontDescriptor");
  const type1 = pdf.find(descriptor, "FontFile");
  if (type1 instanceof Stream) {
    const program = pdf.unpackIfGood(type1).toString("latin1").split("eexec")[0];
    const table = [];
    for (const [, code, name] of program.matchAll(/dup\s+(\d{1,3})\s*\/(\S+)\s+put/g)) {
      table[code] = lettersOfName(name);
    }
    if (table.length > 0) return table;
    if (/\/Encoding\s+StandardEncoding/.test(program)) return STANDARD;
  }
  const compact = pdf.find(descriptor, "FontFile3");
  if (compact instanceof Stream) {
    const names = readGlyphNames(pdf.unpackIfGood(compact));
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

// For the fonts that every reader has, and so the PDF can leave out how wide they are.
function usualWidths(name) {
  if (/courier|mono/i.test(name)) return () => 0.6;
  const isBold = /bold|black/i.test(name);
  const isItalic = /ital|obli/i.test(name);
  const isTimes = /times|serif|roman/i.test(name);
  const bold = isBold ? "Bold" : "";
  // The letters of the others are as wide if they are italic.
  const times = `Times-${bold}${isItalic ? "Italic" : ""}`;
  const helvetica = isBold ? "Helvetica-Bold" : "Helvetica";
  const widths = WIDTHS[isTimes ? times.replace(/-$/, "-Roman") : helvetica];
  return (code) => (widths[code - 32] ?? 500) / 1000;
}

// Its codes can have several bytes, and each is the number of a glyph or a letter in an Asian encoding.
function compositeFont(pdf, dict, letters) {
  const child = pdf.find(dict, "DescendantFonts", 0);
  const encoding = pdf.find(dict, "Encoding");
  const name = encoding instanceof Name ? encoding.name : "";
  // The list of the glyph of each code, if the PDF has one.
  const own = encoding instanceof Stream ? readMap(pdf, encoding) : undefined;
  const asian = ASIAN.find(([pattern]) => pattern.test(name))?.[1];
  const decoder = asian && new TextDecoder(asian);
  const widths = readWidths(pdf, child);
  const normal = pdf.find(child, "DW") ?? 1000;
  let glyphs;
  const fromFont = (glyph) => {
    glyphs ??= lettersOfGlyphs(pdf, child);
    return glyphs.get(glyph);
  };
  const widthOf = (glyph, size) => {
    if (asian) return size === 1 ? 500 : normal;
    return widths.get(glyph) ?? normal;
  };
  return {
    isVertical: /-V$/.test(name) || Boolean(own?.isVertical),
    *codes(bytes) {
      for (let at = 0; at < bytes.length; ) {
        const size = own ? own.sizeAt(bytes, at) : sizeOfLetter(asian, bytes[at]);
        const part = bytes.subarray(at, at + size);
        at += part.length;
        const code = numberOf(part);
        const glyph = own ? own.glyphOf(code) : code;
        const width = Number(widthOf(glyph, part.length)) / 1000 || 0;
        const text = letters?.get(code) ?? decoder?.decode(part) ?? fromFont(glyph) ?? UNKNOWN;
        yield { text, width, isSpace: part.length === 1 && code === 32 };
      }
    },
  };
}

// How many bytes a code has, by the first one of them.
function sizeOfLetter(encoding, first) {
  if (encoding === undefined) return 2;
  if (encoding === "utf-16be") return first >= 0xd8 && first <= 0xdb ? 4 : 2;
  // Half of the letters of one byte in Japanese are above the ones of ASCII.
  const isHalf = encoding === "shift_jis" && first >= 0xa0 && first < 0xe0;
  return first < 0x80 || isHalf ? 1 : 2;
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
  const places = pdf.unpackIfGood(map);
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
    const table = readTables(pdf.unpackIfGood(stream), 0).get("cmap")?.content;
    if (table) eachCharacter(table, add, lists);
  } catch (error) {
    // The font can still have the shapes of the letters.
    if (!isDamage(error)) throw error;
  }
}
