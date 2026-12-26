// The part of node:zlib that the formats use. Browsers can unpack too, but only a stream at a time and not in the
// middle of a function, as the formats need.
import { Buffer } from "./buffer.js";

export const constants = { Z_FINISH: 4, Z_SYNC_FLUSH: 2 };

const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DISTANCES = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385,
  24577,
];
const DISTANCE_BITS = DISTANCES.map((_, index) => Math.max(0, (index >> 1) - 1));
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
    let code = next[size]++;
    let place = 0;
    for (let bit = 0; bit < size; bit++, code >>= 1) place = (place << 1) | (code & 1);
    for (; place < table.length; place += 1 << size) table[place] = (symbol << 4) | size;
  }
  return { table, mask: table.length - 1 };
}

let fixed;
function fixedTables() {
  const sizes = Uint8Array.from({ length: 288 }, (_, symbol) => (symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8));
  return (fixed ??= { letters: makeTable(sizes, true), distances: makeTable(new Uint8Array(32).fill(5), true) });
}

// Unpacks from a place. If the data stops in the middle, the result says so and has all that could be read.
function inflate(bytes, start, limit) {
  let at = start;
  let [hold, bits] = [0, 0];
  let out = new Uint8Array(Math.min(limit, Math.max(1024, (bytes.length - start) * 4)));
  let size = 0;

  const makeRoom = (more) => {
    if (size + more > limit) throw problem("ERR_BUFFER_TOO_LARGE", "too large");
    if (size + more <= out.length) return;
    const larger = new Uint8Array(Math.min(limit, Math.max(size + more, out.length * 2)));
    larger.set(out.subarray(0, size));
    out = larger;
  };
  // Leaves at least `count` bits ready, or as many as there are.
  const fill = (count) => {
    while (bits < count && at < bytes.length) {
      hold |= bytes[at++] << bits;
      bits += 8;
    }
    return bits >= count;
  };
  const take = (count) => {
    const value = hold & ((1 << count) - 1);
    hold >>>= count;
    bits -= count;
    return value;
  };
  // The next symbol, or undefined at the end of the data.
  const read = ({ table, mask }) => {
    fill(15);
    const entry = table[hold & mask];
    // The bits that are not there count as 0. Without a code, one bit is enough to know that it is wrong.
    const length = entry & 15;
    if (bits < (length || 1)) return undefined;
    if (length === 0) throw damaged();
    hold >>>= length;
    bits -= length;
    return entry >> 4;
  };
  const result = (isWhole) => ({ content: out.subarray(0, size), isWhole, end: at - (bits >> 3) });

  for (let isLast = false; !isLast; ) {
    if (!fill(3)) return result(false);
    isLast = take(1) === 1;
    const type = take(2);
    if (type === 3) throw damaged();
    if (type === 0) {
      take(bits & 7);
      if (!fill(16)) return result(false);
      const length = take(16);
      if (!fill(16)) return result(false);
      if ((take(16) ^ 0xffff) !== length) throw damaged();
      // Bytes that were read before they were needed.
      at -= bits >> 3;
      hold = bits = 0;
      const part = bytes.subarray(at, at + length);
      makeRoom(part.length);
      out.set(part, size);
      size += part.length;
      at += part.length;
      if (part.length < length) return result(false);
      continue;
    }

    let tables = type === 1 ? fixedTables() : undefined;
    if (!tables) {
      if (!fill(14)) return result(false);
      const [letters, distances, codes] = [take(5) + 257, take(5) + 1, take(4) + 4];
      if (letters > 286 || distances > 30) throw damaged();
      const codeSizes = new Uint8Array(19);
      for (let index = 0; index < codes; index++) {
        if (!fill(3)) return result(false);
        codeSizes[ORDER[index]] = take(3);
      }
      const codeTable = makeTable(codeSizes, true);
      const sizes = new Uint8Array(letters + distances);
      for (let index = 0; index < sizes.length; ) {
        const symbol = read(codeTable);
        if (symbol === undefined) return result(false);
        if (symbol < 16) {
          sizes[index++] = symbol;
          continue;
        }
        const [extra, least] = { 16: [2, 3], 17: [3, 3], 18: [7, 11] }[symbol];
        if (!fill(extra)) return result(false);
        if (symbol === 16 && index === 0) throw damaged();
        const value = symbol === 16 ? sizes[index - 1] : 0;
        const count = least + take(extra);
        if (index + count > sizes.length) throw damaged();
        sizes.fill(value, index, (index += count));
      }
      // Nothing could end this block.
      if (sizes[256] === 0) throw damaged();
      tables = { letters: makeTable(sizes.subarray(0, letters), false), distances: makeTable(sizes.subarray(letters), false) };
    }

    for (;;) {
      const symbol = read(tables.letters);
      if (symbol === undefined) return result(false);
      if (symbol < 256) {
        if (size === out.length) makeRoom(1);
        out[size++] = symbol;
        continue;
      }
      if (symbol === 256) break;
      if (symbol > 285) throw damaged();
      const lengthBits = LENGTH_BITS[symbol - 257];
      if (!fill(lengthBits)) return result(false);
      const length = LENGTHS[symbol - 257] + take(lengthBits);
      const code = read(tables.distances);
      if (code === undefined) return result(false);
      if (code > 29) throw damaged();
      if (!fill(DISTANCE_BITS[code])) return result(false);
      const distance = DISTANCES[code] + take(DISTANCE_BITS[code]);
      if (distance > size) throw damaged();
      if (size + length > out.length) makeRoom(length);
      // It can repeat what it has just written.
      for (let from = size - distance, end = size + length; size < end; ) out[size++] = out[from++];
    }
  }
  return result(true);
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
  if (((bytes[0] << 8) | bytes[1]) % 31 !== 0 || (bytes[0] & 15) !== 8 || bytes[0] >> 4 > 7) throw damaged();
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
    if (at + 2 <= bytes.length && (crc32(bytes.subarray(start, at)) & 0xffff) !== (bytes[at] | (bytes[at + 1] << 8))) throw damaged();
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
  for (let index = 1; index < 4; index++) CRC[index][byte] = (CRC[index - 1][byte] >>> 8) ^ CRC[0][CRC[index - 1][byte] & 255];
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
  let [a, b] = [1, 0];
  for (let at = 0; at < bytes.length; ) {
    // The most that fits in 32 bits without a division.
    for (const end = Math.min(bytes.length, at + 3800); at < end; at++) b += a += bytes[at];
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}
