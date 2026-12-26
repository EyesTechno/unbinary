import { isDamage } from "./pdf-errors.js";
import { CFF_NAMES } from "./pdf-glyphs.js";

// A CFF font, which is the kind that most programs put in a PDF.

// The name of the glyph of each code, or undefined if the font uses numbers or is damaged.
export function readGlyphNames(bytes) {
  try {
    const { end } = readParts(bytes, bytes.readUInt8(2));
    const top = readParts(bytes, end);
    const texts = readParts(bytes, top.end).parts;
    const { glyphs, names, codes, isNumbered } = readTop(top.parts[0]);
    // Below these numbers they are lists of the standard, and not places.
    if (isNumbered || names < 3 || codes < 2) return undefined;
    const nameOf = (id) => CFF_NAMES[id] ?? texts[id - CFF_NAMES.length]?.toString("latin1");
    const ids = readNames(bytes, names, bytes.readUInt16BE(glyphs));
    return readCodes(bytes, codes, ids.map(nameOf), nameOf);
  } catch (error) {
    if (!isDamage(error) && !(error instanceof TypeError)) throw error;
    return undefined;
  }
}

// A list of parts, after how many there are and where each one ends.
function readParts(bytes, at) {
  const count = bytes.readUInt16BE(at);
  if (count === 0) return { parts: [], end: at + 2 };
  const size = bytes.readUInt8(at + 2);
  const start = at + 2 + (count + 1) * size;
  const placeOf = (index) => start + bytes.readUIntBE(at + 3 + index * size, size);
  const places = Array.from({ length: count + 1 }, (_, index) => placeOf(index));
  return { parts: places.slice(1).map((end, index) => bytes.subarray(places[index], end)), end: places.at(-1) };
}

// Which byte says each thing in the settings of a font.
const NAMES = 15;
const CODES = 16;
const GLYPHS = 17;
const TWO_BYTES = 12;
const IS_NUMBERED = 30;
const LAST_SETTING = 21;

// Where the glyphs, their names and their codes are. The value of each setting goes before it.
function readTop(bytes) {
  const settings = new Map([
    [GLYPHS, 0],
    [NAMES, 0],
    [CODES, 0],
  ]);
  let isNumbered = false;
  let value;
  let at = 0;
  while (at < bytes.length) {
    const byte = bytes[at];
    if (byte > LAST_SETTING) ({ value, end: at } = readNumber(bytes, at));
    else {
      if (byte === TWO_BYTES && bytes[at + 1] === IS_NUMBERED) isNumbered = true;
      settings.set(byte, value);
      value = undefined;
      at += byte === TWO_BYTES ? 2 : 1;
    }
  }
  return { glyphs: settings.get(GLYPHS), names: settings.get(NAMES), codes: settings.get(CODES), isNumbered };
}

// The number that starts here, and where the next thing does.
function readNumber(bytes, at) {
  const byte = bytes[at];
  if (byte === 28) return { value: bytes.readInt16BE(at + 1), end: at + 3 };
  if (byte === 29) return { value: bytes.readInt32BE(at + 1), end: at + 5 };
  if (byte === 30) return { value: 0, end: endOfDecimals(bytes, at + 1) };
  if (byte < 247) return { value: byte - 139, end: at + 1 };
  const next = bytes.readUInt8(at + 1);
  const value = byte < 251 ? (byte - 247) * 256 + next + 108 : -(byte - 251) * 256 - next - 108;
  return { value, end: at + 2 };
}

// A number with decimals, which none of the places is. It ends in the byte where one of the halves is 15.
function endOfDecimals(bytes, start) {
  let at = start;
  while (at < bytes.length && (bytes[at] & 15) !== 15 && bytes[at] >> 4 !== 15) at++;
  return at + 1;
}

// The number of the name of each glyph, in ranges or one by one. The first glyph is the one for what is missing.
function readNames(bytes, start, count) {
  const ids = [0];
  const sizeOfMore = bytes.readUInt8(start);
  let at = start + 1;
  while (ids.length < count) {
    const first = bytes.readUInt16BE(at);
    const more = sizeOfMore === 0 ? 0 : bytes.readUIntBE(at + 2, sizeOfMore);
    at += 2 + sizeOfMore;
    for (let id = first; id <= first + more && ids.length < count; id++) ids.push(id);
  }
  return ids;
}

const HAS_MORE = 1;
const HAS_EXTRAS = 0x80;

// The name of each code, which are in the order of the glyphs, and at the end some codes that have a name of their own.
function readCodes(bytes, start, names, nameOf) {
  const table = [];
  const kind = bytes.readUInt8(start);
  const count = bytes.readUInt8(start + 1);
  let at = start + 2;
  let glyph = 1;
  for (let index = 0; index < count; index++) {
    const first = bytes.readUInt8(at);
    const more = kind & HAS_MORE ? bytes.readUInt8(at + 1) : 0;
    at += kind & HAS_MORE ? 2 : 1;
    for (let code = first; code <= first + more; code++) {
      table[code] = names[glyph];
      glyph++;
    }
  }
  if (kind & HAS_EXTRAS) {
    const extras = bytes.readUInt8(at);
    for (let index = 0; index < extras; index++) {
      const extra = at + 1 + index * 3;
      table[bytes.readUInt8(extra)] = nameOf(bytes.readUInt16BE(extra + 1));
    }
  }
  return table;
}
