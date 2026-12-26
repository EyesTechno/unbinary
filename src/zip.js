import { crc32, inflateRawSync } from "node:zlib";
import { LIMITS, Unreadable } from "./limits.js";

const END = 0x06054b50;
const END_64 = 0x06064b50;
const LOCATOR_64 = 0x07064b50;
const ENTRY = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_COMMENT = 0xffff;

// Reads a ZIP file in memory. Nothing is ever written to disk, so names such as "../x" are just text.
export class Zip {
  #bytes;
  #entries = new Map();
  #lenient = new Map();
  #unpacked = 0;
  // Where each part starts, in order, and at the end the list of parts.
  #starts = [];

  constructor(bytes) {
    this.#bytes = bytes;
    try {
      this.#readDirectory();
    } catch (error) {
      if (error instanceof RangeError) throw new Unreadable("the ZIP directory is damaged");
      throw error;
    }
  }

  get names() {
    return [...this.#entries.keys()].sort();
  }

  has(name) {
    return this.#find(name) !== undefined;
  }

  read(name) {
    const entry = this.#find(name);
    if (!entry) throw new Unreadable(`${name} is missing`);
    entry.content ??= this.#unpack(entry);
    return entry.content;
  }

  #find(name) {
    return this.#entries.get(name) ?? this.#lenient.get(key(name));
  }

  #readDirectory() {
    const { count, offset, moved } = this.#findDirectory();
    this.#starts.push(offset);
    let at = offset;
    for (let index = 0; index < count; index++) {
      const { entry, end } = readEntry(this.#bytes, at);
      entry.start += moved;
      this.#starts.push(entry.start);
      this.#entries.set(entry.name, entry);
      this.#lenient.set(key(entry.name), entry);
      at = end;
    }
    this.#starts.sort((a, b) => a - b);
  }

  // How many parts there are, where their list starts, and how far everything is from where the file says.
  #findDirectory() {
    const bytes = this.#bytes;
    const end = findEnd(bytes);
    let count = bytes.readUInt16LE(end + 10);
    let offset = bytes.readUInt32LE(end + 16);
    // With something before the ZIP, such as another ZIP, every position moves.
    let moved = Math.max(0, end - bytes.readUInt32LE(end + 12) - offset);
    if (end >= 20 && bytes.readUInt32LE(end - 20) === LOCATOR_64) {
      const end64 = Number(bytes.readBigUInt64LE(end - 12));
      if (bytes.readUInt32LE(end64) !== END_64) throw new Unreadable("the ZIP directory is damaged");
      count = Number(bytes.readBigUInt64LE(end64 + 32));
      offset = Number(bytes.readBigUInt64LE(end64 + 48));
      moved = 0;
    }
    if (count > LIMITS.zipEntries) throw new Unreadable(`it has more than ${LIMITS.zipEntries} parts`);

    if (count > 0 && bytes.readUInt32LE(offset + moved) !== ENTRY) moved = 0;
    return { count, offset: offset + moved, moved };
  }

  // Where the part after the one that starts here does, by halves because there can be many.
  #endOf(start) {
    let [low, high] = [0, this.#starts.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.#starts[middle] > start) high = middle;
      else low = middle + 1;
    }
    return this.#starts[low] ?? this.#bytes.length;
  }

  #unpack(entry) {
    const bytes = this.#bytes;
    if (entry.encrypted) throw new Unreadable("it is encrypted");
    if (entry.start + 30 > bytes.length || bytes.readUInt32LE(entry.start) !== LOCAL) {
      throw new Unreadable(`${entry.name} is damaged`);
    }
    const nameEnd = entry.start + 30 + bytes.readUInt16LE(entry.start + 26);
    // Each part has its name twice. If they are not the same, other programs can see something else in this file.
    if (!bytes.subarray(entry.start + 30, nameEnd).equals(entry.rawName)) {
      throw new Unreadable(`${entry.name} has another name inside the ZIP`);
    }
    const start = nameEnd + bytes.readUInt16LE(entry.start + 28);
    if (start + entry.packedSize > this.#endOf(entry.start)) {
      throw new Unreadable(`${entry.name} overlaps with another part`);
    }
    const packed = bytes.subarray(start, start + entry.packedSize);
    const left = LIMITS.unpackedBytes - this.#unpacked;
    let content;
    // Some programs say that a part is compressed and leave it empty.
    if (entry.method === 0 || entry.packedSize === 0) content = packed;
    else if (entry.method === 8) content = inflate(packed, left, entry.name);
    else throw new Unreadable(`${entry.name} uses a compression that is not supported`);
    if (content.length > left) throw tooLarge();
    if (crc32(content) !== entry.crc) throw new Unreadable(`${entry.name} is damaged`);
    this.#unpacked += content.length;
    return content;
  }
}

// The end of the directory, which is the last thing in the file, apart from a comment.
function findEnd(bytes) {
  let end = bytes.length - 22;
  const first = Math.max(0, end - MAX_COMMENT);
  while (end >= first && bytes.readUInt32LE(end) !== END) end--;
  if (end < first) throw new Unreadable("the ZIP directory is missing");
  return end;
}

// One of the parts in the directory, and where the next one is.
function readEntry(bytes, at) {
  if (bytes.readUInt32LE(at) !== ENTRY) throw new Unreadable("the ZIP directory is damaged");
  const nameEnd = at + 46 + bytes.readUInt16LE(at + 28);
  const extraEnd = nameEnd + bytes.readUInt16LE(at + 30);
  const entry = {
    name: bytes.toString("utf8", at + 46, nameEnd),
    rawName: bytes.subarray(at + 46, nameEnd),
    encrypted: (bytes.readUInt16LE(at + 8) & 1) === 1,
    method: bytes.readUInt16LE(at + 10),
    crc: bytes.readUInt32LE(at + 16),
    packedSize: bytes.readUInt32LE(at + 20),
    size: bytes.readUInt32LE(at + 24),
    start: bytes.readUInt32LE(at + 42),
  };
  readZip64Sizes(entry, bytes.subarray(nameEnd, extraEnd));
  return { entry, end: extraEnd + bytes.readUInt16LE(at + 32) };
}

// Office finds parts without regard to case, and some programs write "\" or a "/" at the start.
function key(name) {
  return name.replaceAll("\\", "/").replace(/^\//, "").toLowerCase();
}

// Sizes over 4 GB are in an extra field, in this order and only if the normal one is full.
function readZip64Sizes(entry, extra) {
  for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) {
    if (extra.readUInt16LE(at) !== 1) continue;
    let value = at + 4;
    for (const field of ["size", "packedSize", "start"]) {
      if (entry[field] !== 0xffffffff) continue;
      entry[field] = Number(extra.readBigUInt64LE(value));
      value += 8;
    }
    return;
  }
}

function inflate(packed, maxOutputLength, name) {
  if (maxOutputLength < 1) throw tooLarge();
  try {
    return inflateRawSync(packed, { maxOutputLength });
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
    throw new Unreadable(`${name} is damaged`);
  }
}

const tooLarge = () => new Unreadable("its content is too large once unpacked");
