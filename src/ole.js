import { checksum } from "./checksum.js";
import { Decoder } from "./encoding.js";
import { LIMITS, Unreadable } from "./limits.js";
import { section } from "./office.js";

const SIGNATURE = Buffer.from("d0cf11e0a1b11ae1", "hex");
// The largest number that is a sector. The ones above mean the end, or an empty one.
const LAST_SECTOR = 0xfffffffa;
const ENTRY_BYTES = 128;
const STORAGE = 1;
const STREAM = 2;

export const isOle = ({ bytes }) => bytes.subarray(0, 8).equals(SIGNATURE);

// Reads the container of the old Office files, which is like a small disk with folders and files, called streams.
export class Ole {
  #bytes;
  #sectorSize;
  #table = [];
  #smallTable = [];
  #small;
  #smallest;
  #streams = new Map();
  #unpacked = 0;

  constructor(bytes) {
    this.#bytes = bytes;
    try {
      this.#readHeader();
    } catch (error) {
      if (error instanceof RangeError) throw damaged();
      throw error;
    }
  }

  get names() {
    return [...this.#streams.keys()].sort();
  }

  // The large and small letters of a name are the same one.
  has(name) {
    return this.#find(name) !== undefined;
  }

  #find(name) {
    return (
      this.#streams.get(name) ??
      this.#streams.get(this.names.find((other) => other.toUpperCase() === name.toUpperCase()))
    );
  }

  read(name) {
    const stream = this.#find(name);
    if (!stream) throw new Unreadable(`${name} is missing`);
    stream.content ??= this.#readStream(stream);
    return stream.content;
  }

  #readHeader() {
    const bytes = this.#bytes;
    const shift = bytes.readUInt16LE(30);
    if (bytes.length < 512 || (shift !== 9 && shift !== 12) || bytes.readUInt16LE(32) !== 6) throw damaged();
    this.#sectorSize = 2 ** shift;
    this.#smallest = bytes.readUInt32LE(56);

    // The list of sectors with the table is in the header, and goes on in others if it does not fit.
    const tableSectors = [];
    const add = (from, to) => {
      for (let at = from; at < to; at += 4)
        if (bytes.readUInt32LE(at) <= LAST_SECTOR) tableSectors.push(bytes.readUInt32LE(at));
    };
    add(76, 512);
    const seen = new Set();
    for (let next = bytes.readUInt32LE(68); next <= LAST_SECTOR;) {
      if (seen.has(next)) throw damaged();
      seen.add(next);
      const start = this.#positionOf(next);
      add(start, start + this.#sectorSize - 4);
      next = bytes.readUInt32LE(start + this.#sectorSize - 4);
    }
    if (tableSectors.length > bytes.length / this.#sectorSize) throw damaged();
    this.#table = numbersOf(Buffer.concat(tableSectors.map((sector) => this.#sector(sector))));

    const directory = this.#follow(bytes.readUInt32LE(48));
    this.#smallTable = numbersOf(this.#follow(bytes.readUInt32LE(60)));
    this.#readDirectory(directory);
  }

  #positionOf(sector) {
    return (sector + 1) * this.#sectorSize;
  }

  #sector(sector) {
    const start = this.#positionOf(sector);
    if (start >= this.#bytes.length) throw damaged();
    return this.#bytes.subarray(start, start + this.#sectorSize);
  }

  // The content that starts at a sector. The table says which one comes after each.
  #follow(start, size = Infinity) {
    const sectors = [];
    let length = 0;
    for (let next = start; next <= LAST_SECTOR && length < size; next = this.#table[next] ?? Infinity) {
      if (sectors.length > this.#table.length) throw damaged();
      sectors.push(this.#sector(next));
      length += sectors.at(-1).length;
    }
    return Buffer.concat(sectors);
  }

  #readDirectory(directory) {
    const entries = [];
    for (let at = 0; at + ENTRY_BYTES <= directory.length; at += ENTRY_BYTES) {
      const entry = directory.subarray(at, at + ENTRY_BYTES);
      entries.push({
        name: entry.toString("utf16le", 0, Math.max(0, Math.min(64, entry.readUInt16LE(64)) - 2)),
        type: entry[66],
        left: entry.readUInt32LE(68),
        right: entry.readUInt32LE(72),
        child: entry.readUInt32LE(76),
        start: entry.readUInt32LE(116),
        // The other half is only for files over 2 GB, and some programs leave rubbish there.
        size: entry.readUInt32LE(120),
      });
      if (entries.length > LIMITS.zipEntries) throw new Unreadable(`it has more than ${LIMITS.zipEntries} parts`);
    }
    const [root] = entries;
    if (!root) throw damaged();
    this.#small = () => this.#follow(root.start, root.size);

    const seen = new Set();
    const pending = [{ index: root.child, folder: "" }];
    while (pending.length > 0) {
      const { index, folder } = pending.pop();
      const entry = entries[index];
      if (!entry || seen.has(index)) continue;
      seen.add(index);
      pending.push({ index: entry.left, folder }, { index: entry.right, folder });
      if (entry.type === STREAM) this.#streams.set(folder + entry.name, entry);
      else if (entry.type === STORAGE) pending.push({ index: entry.child, folder: `${folder}${entry.name}/` });
    }
  }

  #readStream({ name, start, size }) {
    if (this.#unpacked + size > LIMITS.unpackedBytes) throw new Unreadable("its content is too large once unpacked");
    this.#unpacked += size;
    if (size === 0) return Buffer.alloc(0);
    const content = size < this.#smallest ? this.#followSmall(start, size) : this.#follow(start, size);
    if (content.length < size) throw new Unreadable(`${name} is damaged`);
    return content.subarray(0, size);
  }

  // Short streams are in pieces of 64 bytes, all of them inside another stream.
  #followSmall(start, size) {
    if (typeof this.#small === "function") this.#small = this.#small();
    const pieces = [];
    for (
      let next = start;
      next <= LAST_SECTOR && pieces.length * 64 < size;
      next = this.#smallTable[next] ?? Infinity
    ) {
      pieces.push(this.#small.subarray(next * 64, (next + 1) * 64));
    }
    return Buffer.concat(pieces);
  }
}

function numbersOf(bytes) {
  const numbers = [];
  for (let at = 0; at + 4 <= bytes.length; at += 4) numbers.push(bytes.readUInt32LE(at));
  return numbers;
}

const damaged = () => new Unreadable("its container is damaged");

// Every stream with its checksum. Images, macros and formats only show up here.
export function* listStreams(ole) {
  const lines = ole.names.map((name) => `${name} ${checksum(ole.read(name))}`);
  yield* section("Parts", lines);
}

const CODE_PAGES = {
  874: "windows-874",
  932: "shift_jis",
  936: "gbk",
  949: "euc-kr",
  950: "big5",
  1200: "utf-16le",
  10000: "macintosh",
  10007: "x-mac-cyrillic",
  20127: "windows-1252",
  20866: "koi8-r",
  21866: "koi8-u",
  28592: "iso-8859-2",
  28595: "iso-8859-5",
  54936: "gb18030",
  65001: "utf-8",
  866: "ibm866",
  367: "windows-1252",
  32768: "macintosh",
  32769: "windows-1252",
};

// Decodes text in a code page of Windows. If Node does not know it, only the letters of ASCII are certain.
export function decoderOf(page) {
  try {
    return new Decoder(CODE_PAGES[page] ?? `windows-${page}`);
  } catch {
    return { decode: (bytes) => bytes.toString("latin1").replace(/[\x80-\xff]/g, "\ufffd") };
  }
}

const SUMMARY = {
  2: "Title",
  3: "Subject",
  4: "Author",
  14: "Manager",
  15: "Company",
  102: "Category",
  5: "Keywords",
  6: "Description",
};
const SUMMARY_NAME = "\x05SummaryInformation";
const DOCUMENT_NAME = "\x05DocumentSummaryInformation";

// What the document says about itself, without the dates, counts and last user, which change on every save.
export function* olePropertyLines(ole) {
  let lines;
  try {
    const found = new Map();
    const [summary] = ole.has(SUMMARY_NAME) ? propertySets(ole.read(SUMMARY_NAME)) : [];
    const [more, custom] = ole.has(DOCUMENT_NAME) ? propertySets(ole.read(DOCUMENT_NAME)) : [];
    for (const id of [2, 3, 4, 5, 6]) found.set(id, summary?.values.get(id));
    found.set(102, more?.values.get(2)).set(14, more?.values.get(14)).set(15, more?.values.get(15));
    lines = [2, 3, 4, 14, 15, 102, 5, 6].filter((id) => found.get(id)).map((id) => `${SUMMARY[id]}: ${found.get(id)}`);
    for (const [id, name] of custom?.names ?? []) {
      const value = custom.values.get(id);
      if (value) lines.push(`${name} (custom): ${value}`);
    }
  } catch (error) {
    // The rest of the document can still be read.
    if (!(error instanceof RangeError)) throw error;
    lines = ["(not shown: they are damaged)"];
  }
  yield* section("Properties", lines);
}

function propertySets(bytes) {
  const count = Math.min(bytes.readUInt32LE(24), 2);
  return Array.from({ length: count }, (_, index) => readSet(bytes.subarray(bytes.readUInt32LE(28 + index * 20 + 16))));
}

function readSet(set) {
  const places = new Map();
  const count = set.readUInt32LE(4);
  for (let index = 0; index < count; index++)
    places.set(set.readUInt32LE(8 + index * 8), set.readUInt32LE(12 + index * 8));
  const page = places.has(1) ? set.readUInt16LE(places.get(1) + 4) : 1252;
  const decoder = decoderOf(page);

  const names = new Map();
  if (places.has(0)) {
    let at = places.get(0);
    const total = set.readUInt32LE(at);
    at += 4;
    for (let index = 0; index < total; index++) {
      const id = set.readUInt32LE(at);
      const length = set.readUInt32LE(at + 4) * (page === 1200 ? 2 : 1);
      names.set(id, untilZero(decoder.decode(part(set, at + 8, length))));
      // With two bytes for each letter, every name starts at a multiple of four.
      at += 8 + (page === 1200 ? Math.ceil(length / 4) * 4 : length);
    }
  }
  const values = new Map();
  for (const [id, at] of places) if (id > 1) values.set(id, readValue(set, at, decoder));
  return { names, values };
}

const untilZero = (text) => text.replace(/\0.*/s, "");
const oneLine = (text) =>
  untilZero(text)
    .trim()
    .replace(/\s*[\r\n]\s*/g, "<br>");

function part(bytes, from, length) {
  if (from + length > bytes.length) throw new RangeError();
  return bytes.subarray(from, from + length);
}

// The text of a property, or undefined if it is of a type that people do not write.
function readValue(set, at, decoder) {
  const type = set.readUInt16LE(at);
  if (type === 2) return String(set.readInt16LE(at + 4));
  if (type === 3) return String(set.readInt32LE(at + 4));
  if (type === 5) return String(set.readDoubleLE(at + 4));
  if (type === 11) return set.readUInt16LE(at + 4) ? "true" : "false";
  if (type === 30) return oneLine(decoder.decode(part(set, at + 8, set.readUInt32LE(at + 4))));
  if (type === 31) return oneLine(part(set, at + 8, set.readUInt32LE(at + 4) * 2).toString("utf16le"));
  if (type === 64) {
    // Tenths of a microsecond since 1601.
    const date = new Date(Number(set.readBigUInt64LE(at + 4) / 10_000n) - 11_644_473_600_000);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString().replace(".000Z", "Z");
  }
  return undefined;
}
