import { Decoder } from "./encoding.js";
import { Unreadable } from "./limits.js";

// Where each table is in the header of the file, as positions in its list of pairs.
const TABLES = {
  styles: 1,
  footnoteMarks: 2,
  footnotes: 3,
  commentMarks: 4,
  comments: 5,
  sections: 6,
  headers: 11,
  characters: 12,
  paragraphs: 13,
  fonts: 15,
  pieces: 33,
  authors: 36,
  endnoteMarks: 46,
  endnotes: 47,
  boxes: 56,
  headerBoxes: 58,
};
const FIRST_PAIR = 154;
// The parts of the text, one after the other, by where the header says how long they are.
const STORIES = [
  ["main", 76],
  ["footnotes", 80],
  ["headers", 84],
  ["macros", 88],
  ["comments", 92],
  ["endnotes", 96],
  ["boxes", 100],
  ["headerBoxes", 104],
];

// What the changes of format in the file are about.
export const FORMAT = {
  deleted: 0x0800,
  inserted: 0x0801,
  isData: 0x0806,
  data: 0x6a03,
  isSpecial: 0x0855,
  symbol: 0x6a09,
  style: 0x4600,
  inTable: 0x2416,
  rowEnd: 0x2417,
  depth: 0x6649,
  innerCell: 0x244b,
  innerRowEnd: 0x244c,
  level: 0x260a,
  list: 0x460b,
};
const LARGE = new Set([0x6645, 0x6646]);
// Pieces of text can have one change of format in a short way.
const SHORT = {
  0x0e: FORMAT.level,
  0x18: FORMAT.inTable,
  0x19: FORMAT.rowEnd,
  0x41: FORMAT.deleted,
  0x42: FORMAT.inserted,
};
// Letters of one byte are the ones of Windows in the West, also in files of other countries.
const LATIN = new Decoder("windows-1252");

// Reads the structure of the .doc files of Word 97 and later: the text, which is in pieces, and the formats of each
// part of it.
export class WordFile {
  stories = {};
  #bytes;
  #table;
  #data;
  #pieces;
  #characters;
  #paragraphs;

  constructor(ole) {
    const bytes = ole.read("WordDocument");
    this.#bytes = bytes;
    if (bytes.readUInt16LE(2) < 0xc1) throw new Unreadable("it is of a version of Word that is too old");
    const flags = bytes.readUInt16LE(10);
    if (flags & 0x100) throw new Unreadable("it is encrypted");
    this.#table = ole.read(flags & 0x200 ? "1Table" : "0Table");
    this.#data = () => (ole.has("Data") ? ole.read("Data") : Buffer.alloc(0));
    let at = 0;
    for (const [name, place] of STORIES) {
      const length = bytes.readInt32LE(place);
      if (length < 0) throw damaged();
      this.stories[name] = { from: at, to: at + length };
      at += length;
    }
    this.#pieces = this.#readPieces(this.table("pieces"));
    this.#characters = this.#readFormats("characters", (page, index, count) => {
      const place = page[(count + 1) * 4 + index] * 2;
      return place === 0 ? undefined : { changes: cut(page, place + 1, page[place]) };
    });
    this.#paragraphs = this.#readFormats("paragraphs", (page, index, count) => {
      const place = page[(count + 1) * 4 + index * 13] * 2;
      if (place === 0) return undefined;
      const [from, size] = page[place] === 0 ? [place + 2, page[place + 1] * 2] : [place + 1, page[place] * 2 - 1];
      return size < 2 ? undefined : { style: page.readUInt16LE(from), changes: cut(page, from + 2, size - 2) };
    });
  }

  // The bytes of one of the tables, which can be empty.
  table(name) {
    const at = FIRST_PAIR + TABLES[name] * 8;
    const from = this.#bytes.readUInt32LE(at);
    const size = this.#bytes.readUInt32LE(at + 4);
    return size === 0 ? Buffer.alloc(0) : cut(this.#table, from, size);
  }

  // The places in the text that a table has, and the data of each. Each place goes until the next one.
  places(name, size = 0) {
    return placesOf(this.table(name), size);
  }

  // The text between two places, in parts that have the same format.
  *runs(from, to) {
    for (const piece of this.#pieces) {
      let at = Math.max(from, piece.from);
      const end = Math.min(to, piece.to);
      while (at < end) {
        const place = piece.start + (at - piece.from) * piece.width;
        const { found, next } = find(this.#characters, place);
        const count = Math.min(end - at, Math.max(1, Math.ceil((next - place) / piece.width)));
        const bytes = cut(this.#bytes, place, count * piece.width);
        const text = piece.width === 2 ? bytes.toString("utf16le") : LATIN.decode(bytes);
        const format = this.#merge(new Map(), found?.value?.changes, piece.changes);
        yield { text, at, format, paragraphAt: (index) => this.#paragraphAt(place + index * piece.width, piece) };
        at += count;
      }
    }
  }

  // What a field keeps apart from the text, such as the choice in a form. Empty if it is damaged.
  fieldData(format) {
    const place = format.get(FORMAT.data)?.readUInt32LE(0);
    const data = this.#data();
    if (place === undefined || place + 6 > data.length) return Buffer.alloc(0);
    return data.subarray(place + data.readUInt16LE(place + 4), place + data.readUInt32LE(place));
  }

  // The size, margins and columns of the pages of a section, from its data in the table.
  section(data) {
    const place = data.readInt32LE(2);
    return new Map(place < 0 ? [] : changesIn(cut(this.#bytes, place + 2, cut(this.#bytes, place, 2).readUInt16LE(0))));
  }

  #paragraphAt(place, piece) {
    const own = find(this.#paragraphs, place).found?.value;
    return { style: own?.style ?? 0, format: this.#merge(new Map(), own?.changes, piece.changes) };
  }

  #merge(format, ...lists) {
    for (const list of lists) {
      if (!list) continue;
      for (const [code, value] of changesIn(list)) {
        // Too many for one page, so they are somewhere else.
        if (LARGE.has(code)) {
          const data = this.#data();
          const at = value.readUInt32LE(0);
          for (const [other, more] of changesIn(cut(data, at + 2, data.readUInt16LE(at)))) format.set(other, more);
        } else format.set(code, value);
      }
    }
    return format;
  }

  #readPieces(bytes) {
    const lists = [];
    let at = 0;
    while (bytes[at] === 1) {
      const size = bytes.readUInt16LE(at + 1);
      lists.push(cut(bytes, at + 3, size));
      at += 3 + size;
    }
    if (bytes[at] !== 2) throw damaged();
    return placesOf(cut(bytes, at + 5, bytes.readUInt32LE(at + 1)), 8).map(({ from, to, data }) => {
      const start = data.readUInt32LE(2);
      const isShort = (start & 0x40000000) !== 0;
      const change = data.readUInt16LE(6);
      const code = SHORT[(change >> 1) & 0x7f];
      const own = code && Buffer.from([code & 255, code >> 8, change >> 8]);
      const place = start & 0x3fffffff;
      return {
        from,
        to,
        width: isShort ? 1 : 2,
        start: isShort ? place / 2 : place,
        changes: change & 1 ? lists[change >> 1] : own,
      };
    });
  }

  // The formats are in pages of 512 bytes, which say in which bytes of the file each one starts.
  #readFormats(name, read) {
    const formats = [];
    for (const { data } of this.places(name, 4)) {
      const page = cut(this.#bytes, (data.readUInt32LE(0) & 0x3fffff) * 512, 512);
      const count = page[511];
      if ((count + 1) * 4 > 511) throw damaged();
      for (let index = 0; index < count; index++) {
        formats.push({
          from: page.readUInt32LE(index * 4),
          to: page.readUInt32LE(index * 4 + 4),
          value: read(page, index, count),
        });
      }
    }
    return formats.sort((a, b) => a.from - b.from);
  }
}

// The changes of format in a list, as pairs of code and value.
export function changesIn(bytes) {
  const found = [];
  let at = 0;
  while (at + 2 <= bytes.length) {
    const code = bytes.readUInt16LE(at);
    at += 2;
    let size = [1, 1, 2, 4, 2, 2, 0, 3][code >> 13];
    if (size === 0) {
      if (code === 0xd608) size = at + 2 <= bytes.length ? bytes.readUInt16LE(at) + 1 : 0;
      // A list of tabs that is too long says 255, and then how many of each kind.
      else if (code === 0xc615 && bytes[at] === 255) {
        const removed = bytes[at + 1] ?? 0;
        size = 3 + removed * 4 + (bytes[at + 2 + removed * 4] ?? 0) * 3;
      } else size = (bytes[at] ?? 0) + 1;
    }
    if (at + size > bytes.length) break;
    found.push([code, bytes.subarray(at, at + size)]);
    at += size;
  }
  return found;
}

function placesOf(bytes, size) {
  const count = Math.floor((bytes.length - 4) / (4 + size));
  const places = [];
  for (let index = 0; index < count; index++) {
    const start = (count + 1) * 4 + index * size;
    places.push({
      from: bytes.readUInt32LE(index * 4),
      to: bytes.readUInt32LE(index * 4 + 4),
      data: bytes.subarray(start, start + size),
    });
  }
  return places;
}

// The one that has a place, if any, and where the next one starts.
function find(list, place) {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle].from <= place) low = middle + 1;
    else high = middle;
  }
  const found = list[low - 1];
  if (found && place < found.to) return { found, next: found.to };
  return { next: list[low]?.from ?? Infinity };
}

function cut(bytes, from, size) {
  if (from + size > bytes.length) throw damaged();
  return bytes.subarray(from, from + size);
}

const damaged = () => new Unreadable("the document is damaged");
