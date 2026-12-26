// Old Excel files are a list of records: a type, a size and up to 8 KB of data. What does not fit goes on in the next
// ones.
import { Unreadable } from "./limits.js";

// The records that have something to show.
export const RECORD = {
  end: 0x0a,
  protect: 0x12,
  password: 0x13,
  externalSheets: 0x17,
  name: 0x18,
  note: 0x1c,
  date1904: 0x22,
  externalName: 0x23,
  encrypted: 0x2f,
  more: 0x3c,
  pane: 0x41,
  codePage: 0x42,
  object: 0x5d,
  column: 0x7d,
  sheet: 0x85,
  numbers: 0xbd,
  richText: 0xd6,
  format: 0xe0,
  merged: 0xe5,
  strings: 0xfc,
  sharedText: 0xfd,
  book: 0x1ae,
  text: 0x1b6,
  link: 0x1b8,
  number: 0x203,
  label: 0x204,
  boolean: 0x205,
  result: 0x207,
  row: 0x208,
  array: 0x221,
  table: 0x236,
  window: 0x23e,
  smallNumber: 0x27e,
  numberFormat: 0x41e,
  shared: 0x4bc,
  start: 0x809,
  formula: 0x06,
  // Some programs use the numbers of older versions.
  formula3: 0x206,
  formula4: 0x406,
};

export const damaged = () => new Unreadable("the workbook is damaged");

// Yields { type, data, more }, where `more` has the rest of the ones that do not fit, until the end of this part of the
// file.
export function* readRecords(bytes, start) {
  let depth = 0;
  let at = start;
  const readData = () => {
    const from = at + 4;
    const to = from + bytes.readUInt16LE(at + 2);
    if (to > bytes.length) throw damaged();
    at = to;
    return bytes.subarray(from, to);
  };
  while (at + 4 <= bytes.length) {
    const type = bytes.readUInt16LE(at);
    const data = readData();
    const more = [];
    while (at + 4 <= bytes.length && bytes.readUInt16LE(at) === RECORD.more) more.push(readData());
    if (type === RECORD.start) depth++;
    // A chart inside a sheet has its own start and end.
    if (depth <= 1) yield { type, data, more };
    if (type === RECORD.end) {
      depth--;
      if (depth <= 0) return;
    }
  }
}

// Text of `count` letters in several records, where each one says if its letters have one byte or two.
export function joinText(parts, count) {
  let text = "";
  for (const part of parts) {
    if (text.length >= count || part.length === 0) break;
    const { width, encoding } = lettersOf(part[0]);
    const size = Math.min((count - text.length) * width, part.length - 1);
    text += part.toString(encoding, 1, 1 + size);
  }
  return text;
}

export function lettersOf(flags) {
  return flags & 1 ? { width: 2, encoding: "utf16le" } : { width: 1, encoding: "latin1" };
}
