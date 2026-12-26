// The part of node:zlib that the formats use. Browsers can unpack too, but only a stream at a time and not in the
// middle of a function, as the formats need.
import { Buffer } from "./buffer.js";

export const constants = { Z_FINISH: 4, Z_SYNC_FLUSH: 2 };

// How long each code of a length is, and how many bits come after it to add to that. The same for the distances.
const LENGTHS = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCES = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385,
  24577,
];
const DISTANCE_BITS = DISTANCES.map((_, index) => Math.max(0, (index >> 1) - 1));
// The sizes of the codes that say the sizes of the others come in this order.
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const problem = (code, message) => Object.assign(new Error(message), { code });
const damaged = () => problem("Z_DATA_ERROR", "invalid data");
const cut = () => problem("Z_BUF_ERROR", "unexpected end of file");

// A table for the next 15 bits or less: each place has the symbol and how many bits its code has.
function makeTable(sizes, mustBeFull) {
  const counts = new Uint16Array(16);
  for (const size of sizes) counts[size]++;
  counts[0] = 0;
  let longest = 15;
  while (longest > 0 && counts[longest] === 0) longest--;
  // Without codes, the table is right as long as no one uses it.
  if (longest === 0) return { table: new Uint32Array(1), mask: 0 };
  let left = 1;
  const next = new Uint16Array(17);
  for (let size = 1; size <= 15; size++) {
    left = left * 2 - counts[size];
    if (left < 0) throw damaged();
    next[size + 1] = (next[size] + counts[size]) << 1;
  }
  if (left > 0 && (mustBeFull || longest !== 1)) throw damaged();

  const table = new Uint32Array(1 << longest);
  for (let symbol = 0; symbol < sizes.length; symbol++) {
    const size = sizes[symbol];
    if (size === 0) continue;
    const first = reverse(next[size], size);
    next[size]++;
    for (let place = first; place < table.length; place += 1 << size) table[place] = (symbol << 4) | size;
  }
  return { table, mask: table.length - 1 };
}

// Codes come with their first bit first, and the rest of the data with the last one first.
function reverse(code, size) {
  let reversed = 0;
  for (let bit = 0; bit < size; bit++) reversed = (reversed << 1) | ((code >> bit) & 1);
  return reversed;
}

let fixed;

// The tables of the blocks that do not bring their own.
function fixedTables() {
  if (!fixed) {
    const sizes = new Uint8Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280);
    fixed = { letters: makeTable(sizes, true), distances: makeTable(new Uint8Array(32).fill(5), true) };
  }
  return fixed;
}

// Unpacks from a place, as { content, isWhole, end }. If the data stops in the middle, isWhole is false and the content
// is all that could be read.
function inflate(bytes, start, limit) {
  const inflater = new Inflater(bytes, start, limit);
  const isWhole = inflater.run();
  return { content: inflater.content, isWhole, end: inflater.end };
}

const END_OF_BLOCK = 256;

// The methods that read return undefined or false if the data ends before.
class Inflater {
  #bytes;
  #at;
  // The next bits, with the first one last, and how many there are.
  #hold = 0;
  #bits = 0;
  #out;
  #size = 0;
  #limit;

  constructor(bytes, start, limit) {
    this.#bytes = bytes;
    this.#at = start;
    this.#limit = limit;
    this.#out = new Uint8Array(Math.min(limit, Math.max(1024, (bytes.length - start) * 4)));
  }

  get content() {
    return this.#out.subarray(0, this.#size);
  }

  // Where the data ends, without the bytes that were read before they were needed.
  get end() {
    return this.#at - (this.#bits >> 3);
  }

  run() {
    let isLast = false;
    while (!isLast) {
      if (!this.#fill(3)) return false;
      isLast = this.#take(1) === 1;
      if (!this.#block(this.#take(2))) return false;
    }
    return true;
  }

  #block(type) {
    if (type === 0) return this.#copyBytes();
    if (type === 3) throw damaged();
    const tables = type === 1 ? fixedTables() : this.#readTables();
    return tables !== undefined && this.#unpackBlock(tables);
  }

  // A block that is not packed: how many bytes it has, twice, and the bytes.
  #copyBytes() {
    this.#take(this.#bits & 7);
    if (!this.#fill(16)) return false;
    const length = this.#take(16);
    if (!this.#fill(16)) return false;
    if ((this.#take(16) ^ 0xffff) !== length) throw damaged();
    this.#at = this.end;
    this.#hold = 0;
    this.#bits = 0;
    const part = this.#bytes.subarray(this.#at, this.#at + length);
    this.#makeRoom(part.length);
    this.#out.set(part, this.#size);
    this.#size += part.length;
    this.#at += part.length;
    return part.length === length;
  }

  // The tables of a block that brings its own.
  #readTables() {
    if (!this.#fill(14)) return undefined;
    const letters = this.#take(5) + 257;
    const distances = this.#take(5) + 1;
    const codes = this.#take(4) + 4;
    if (letters > 286 || distances > 30) throw damaged();
    const codeSizes = new Uint8Array(19);
    for (let index = 0; index < codes; index++) {
      if (!this.#fill(3)) return undefined;
      codeSizes[ORDER[index]] = this.#take(3);
    }
    const sizes = this.#readSizes(makeTable(codeSizes, true), letters + distances);
    if (!sizes) return undefined;
    // Nothing could end this block.
    if (sizes[END_OF_BLOCK] === 0) throw damaged();
    return {
      letters: makeTable(sizes.subarray(0, letters), false),
      distances: makeTable(sizes.subarray(letters), false),
    };
  }

  // The size of each code, or a code that repeats the last one or 0.
  #readSizes(table, count) {
    const sizes = new Uint8Array(count);
    let index = 0;
    while (index < count) {
      const symbol = this.#read(table);
      if (symbol === undefined) return undefined;
      if (symbol < 16) {
        sizes[index] = symbol;
        index++;
        continue;
      }
      const [extra, least] = { 16: [2, 3], 17: [3, 3], 18: [7, 11] }[symbol];
      if (!this.#fill(extra)) return undefined;
      if (symbol === 16 && index === 0) throw damaged();
      const value = symbol === 16 ? sizes[index - 1] : 0;
      const end = index + least + this.#take(extra);
      if (end > count) throw damaged();
      sizes.fill(value, index, end);
      index = end;
    }
    return sizes;
  }

  #unpackBlock({ letters, distances }) {
    for (;;) {
      const symbol = this.#read(letters);
      if (symbol === undefined) return false;
      if (symbol === END_OF_BLOCK) return true;
      if (symbol < END_OF_BLOCK) {
        if (this.#size === this.#out.length) this.#makeRoom(1);
        this.#out[this.#size] = symbol;
        this.#size++;
      } else if (!this.#repeat(symbol, distances)) return false;
    }
  }

  // Writes again a part of what is already there. `symbol` says how long it is.
  #repeat(symbol, distances) {
    if (symbol > 285) throw damaged();
    const lengthBits = LENGTH_BITS[symbol - 257];
    if (!this.#fill(lengthBits)) return false;
    const length = LENGTHS[symbol - 257] + this.#take(lengthBits);
    const code = this.#read(distances);
    if (code === undefined) return false;
    if (code > 29) throw damaged();
    if (!this.#fill(DISTANCE_BITS[code])) return false;
    const distance = DISTANCES[code] + this.#take(DISTANCE_BITS[code]);
    const size = this.#size;
    if (distance > size) throw damaged();
    if (size + length > this.#out.length) this.#makeRoom(length);
    // Byte by byte, because it can repeat what it has just written.
    const out = this.#out;
    for (let at = size; at < size + length; at++) out[at] = out[at - distance];
    this.#size += length;
    return true;
  }

  #makeRoom(more) {
    const needed = this.#size + more;
    if (needed > this.#limit) throw problem("ERR_BUFFER_TOO_LARGE", "too large");
    if (needed <= this.#out.length) return;
    const larger = new Uint8Array(Math.min(this.#limit, Math.max(needed, this.#out.length * 2)));
    larger.set(this.content);
    this.#out = larger;
  }

  // Leaves at least `count` bits ready, or as many as there are.
  #fill(count) {
    while (this.#bits < count && this.#at < this.#bytes.length) {
      this.#hold |= this.#bytes[this.#at] << this.#bits;
      this.#at++;
      this.#bits += 8;
    }
    return this.#bits >= count;
  }

  #take(count) {
    const value = this.#hold & ((1 << count) - 1);
    this.#hold >>>= count;
    this.#bits -= count;
    return value;
  }

  // The next symbol.
  #read({ table, mask }) {
    this.#fill(15);
    const entry = table[this.#hold & mask];
    // The bits that are not there count as 0. Without a code, one bit is enough to know that it is wrong.
    const length = entry & 15;
    if (this.#bits < (length || 1)) return undefined;
    if (length === 0) throw damaged();
    this.#hold >>>= length;
    this.#bits -= length;
    return entry >> 4;
  }
}

const toBuffer = ({ buffer, byteOffset, length }) => new Buffer(buffer, byteOffset, length);
const number = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

export function inflateRawSync(bytes, { maxOutputLength = Infinity } = {}) {
  const { content, isWhole } = inflate(bytes, 0, maxOutputLength);
  if (!isWhole) throw cut();
  return toBuffer(content);
}

export function inflateSync(bytes, { maxOutputLength = Infinity, finishFlush = constants.Z_FINISH } = {}) {
  // With this, the end can be missing.
  const needsEnd = finishFlush === constants.Z_FINISH;
  if (bytes.length < 2) {
    if (needsEnd) throw cut();
    return new Buffer(0);
  }
  const isRight = ((bytes[0] << 8) | bytes[1]) % 31 === 0 && (bytes[0] & 15) === 8 && bytes[0] >> 4 <= 7;
  if (!isRight) throw damaged();
  if (bytes[1] & 32) throw problem("Z_NEED_DICT", "missing dictionary");
  const { content, isWhole, end } = inflate(bytes, 2, maxOutputLength);
  if (isWhole && end + 4 <= bytes.length) {
    const sum = ((bytes[end] << 24) | (bytes[end + 1] << 16) | (bytes[end + 2] << 8) | bytes[end + 3]) >>> 0;
    if (sum !== adler32(content)) throw damaged();
  } else if (needsEnd) throw cut();
  return toBuffer(content);
}

export function gunzipSync(bytes, { maxOutputLength = Infinity } = {}) {
  const parts = [];
  let size = 0;
  let at = 0;
  // There can be several, one after another.
  do {
    const start = skipHeader(bytes, at);
    const { content, isWhole, end } = inflate(bytes, start, maxOutputLength - size);
    if (!isWhole || end + 8 > bytes.length) throw cut();
    if (number(bytes, end) !== crc32(content) || number(bytes, end + 4) !== content.length % 2 ** 32) throw damaged();
    parts.push(content);
    size += content.length;
    at = end + 8;
  } while (at < bytes.length && bytes[at] !== 0);
  return parts.length === 1 ? toBuffer(parts[0]) : Buffer.concat(parts);
}

function skipHeader(bytes, start) {
  if (start + 10 > bytes.length) throw cut();
  const flags = bytes[start + 3];
  if (bytes[start] !== 0x1f || bytes[start + 1] !== 0x8b || bytes[start + 2] !== 8 || flags & 0xe0) throw damaged();
  let at = start + 10;
  if (flags & 4) at += 2 + (bytes[at] | (bytes[at + 1] << 8));
  // The name of the file and a comment.
  for (const flag of [8, 16]) {
    if (!(flags & flag)) continue;
    const end = bytes.indexOf(0, at);
    if (end === -1) throw cut();
    at = end + 1;
  }
  if (flags & 2) {
    const sum = bytes[at] | (bytes[at + 1] << 8);
    if (at + 2 <= bytes.length && (crc32(bytes.subarray(start, at)) & 0xffff) !== sum) throw damaged();
    at += 2;
  }
  if (!(at <= bytes.length)) throw cut();
  return at;
}

// The page says that it does not read the only files that need this one, before it gets here.
export function brotliDecompressSync() {
  throw problem("ERR_FEATURE_UNAVAILABLE_ON_PLATFORM", "Brotli is not available");
}

// Four tables, to go through four bytes at a time.
const CRC = Array.from({ length: 4 }, () => new Int32Array(256));
for (let byte = 0; byte < 256; byte++) {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  CRC[0][byte] = value;
}
for (let byte = 0; byte < 256; byte++) {
  for (let index = 1; index < 4; index++) {
    const before = CRC[index - 1][byte];
    CRC[index][byte] = (before >>> 8) ^ CRC[0][before & 255];
  }
}

export function crc32(bytes) {
  const [first, second, third, fourth] = CRC;
  let value = -1;
  let at = 0;
  for (; at + 4 <= bytes.length; at += 4) {
    value ^= bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
    value = fourth[value & 255] ^ third[(value >>> 8) & 255] ^ second[(value >>> 16) & 255] ^ first[value >>> 24];
  }
  for (; at < bytes.length; at++) value = (value >>> 8) ^ first[(value ^ bytes[at]) & 255];
  return ~value >>> 0;
}

function adler32(bytes) {
  let sum = 1;
  let sums = 0;
  // The most bytes that fit in 32 bits without a division.
  const step = 3800;
  for (let from = 0; from < bytes.length; from += step) {
    const end = Math.min(bytes.length, from + step);
    for (let at = from; at < end; at++) {
      sum += bytes[at];
      sums += sum;
    }
    sum %= 65521;
    sums %= 65521;
  }
  return ((sums << 16) | sum) >>> 0;
}
