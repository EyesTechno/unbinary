import { Unreadable } from "./limits.js";

// Which list of characters to use if there are several, by platform and encoding. The first ones have the most.
const CHARACTER_LISTS = ["3/10", "0/6", "0/4", "3/1", "0/3", "0/2", "0/1", "0/0", "3/0"];

export function slice(bytes, offset, length) {
  if (offset + length > bytes.length) throw damaged();
  return bytes.subarray(offset, offset + length);
}

// The tables of a TrueType or OpenType font, as a map from the tag to { content }.
export function readTables(bytes, start) {
  const tables = new Map();
  const count = bytes.readUInt16BE(start + 4);
  for (let at = start + 12; at < start + 12 + count * 16; at += 16) {
    const content = slice(bytes, bytes.readUInt32BE(at + 8), bytes.readUInt32BE(at + 12));
    tables.set(bytes.toString("latin1", at, at + 4), { content });
  }
  return tables;
}

// Calls add(first, last, glyph) for the characters that have a glyph. The ones after the first have the next glyphs.
// The names say which lists of characters to look for, in this order.
export function eachCharacter(bytes, add, names = CHARACTER_LISTS) {
  const lists = new Map();
  const count = bytes.readUInt16BE(2);
  for (let at = 4; at < 4 + count * 8; at += 8) {
    lists.set(`${bytes.readUInt16BE(at)}/${bytes.readUInt16BE(at + 2)}`, bytes.readUInt32BE(at + 4));
  }
  const best = names.find((name) => lists.has(name));
  if (best) readList(bytes.subarray(lists.get(best)), add);
}

function readList(list, add) {
  const format = list.readUInt16BE(0);
  if (format === 0) {
    for (let code = 0; code < 256; code++) {
      const glyph = list.readUInt8(6 + code);
      if (glyph !== 0) add(code, code, glyph);
    }
  } else if (format === 4) readSegments(list, add);
  else if (format === 6) {
    const first = list.readUInt16BE(6);
    const count = list.readUInt16BE(8);
    for (let index = 0; index < count; index++) {
      const glyph = list.readUInt16BE(10 + index * 2);
      if (glyph !== 0) add(first + index, first + index, glyph);
    }
  } else if (format === 12 || format === 13) readGroups(list, format, add);
  else throw new Unreadable(`its list of characters is of type ${format}, which is not supported`);
}

function readGroups(list, format, add) {
  const count = list.readUInt32BE(12);
  let previous = -1;
  for (let at = 16; at < 16 + count * 12; at += 12) {
    const first = list.readUInt32BE(at);
    const last = list.readUInt32BE(at + 4);
    const glyph = list.readUInt32BE(at + 8);
    if (first <= previous || last < first) throw damaged();
    previous = last;
    // The first glyph is the box for characters that are missing.
    if (glyph !== 0) add(first, last, glyph);
    else if (format === 12 && last > first) add(first + 1, last, 1);
  }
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
      // Without a list of its own, the glyph is at a fixed distance from the code.
      let glyph = code;
      if (offset !== 0 && offset !== 0xffff) {
        const from = place + offset + (code - first) * 2;
        glyph = from + 2 <= list.length ? list.readUInt16BE(from) : 0;
      }
      if (offset === 0 || glyph !== 0) glyph = (glyph + change) & 0xffff;
      if (glyph !== 0) add(code, code, glyph);
    }
  }
}

export const damaged = () => new Unreadable("the font is damaged");
