import { constants, inflateSync } from "node:zlib";
import { damaged, tooLarge } from "./pdf-errors.js";
import { undoFilter } from "./png-filter.js";

// The ways to make the streams of a PDF smaller, or to write them with letters only.

// Each one with its short name. `setting` gives a number of its settings, or the one to use if there is none, and
// `limit` is the most bytes that can come out.
const FILTERS = {
  FlateDecode: (data, setting, limit) => undoPrediction(inflate(data, limit), setting),
  LZWDecode: (data, setting, limit) => undoPrediction(unpackLzw(data, setting("EarlyChange", 1), limit), setting),
  ASCII85Decode: (data) => unpack85(data),
  ASCIIHexDecode: (data) => unpackHex(data),
  RunLengthDecode: (data, setting, limit) => unpackRuns(data, limit),
  Crypt: (data) => data,
};
const SHORT_NAMES = {
  Fl: "FlateDecode",
  LZW: "LZWDecode",
  A85: "ASCII85Decode",
  AHx: "ASCIIHexDecode",
  RL: "RunLengthDecode",
};

// Returns undefined for the ones of images.
export function undoPacking(filter, data, setting, limit) {
  const name = SHORT_NAMES[filter] ?? filter;
  return Object.hasOwn(FILTERS, name) ? FILTERS[name](data, setting, limit) : undefined;
}

function inflate(data, maxOutputLength) {
  const options = { maxOutputLength, finishFlush: constants.Z_SYNC_FLUSH };
  try {
    return inflateSync(data, options);
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
    throw damaged();
  }
}

// Each row can be stored as its difference with the one above.
function undoPrediction(data, setting) {
  const kind = setting("Predictor", 1);
  if (kind < 2) return data;
  const bits = setting("BitsPerComponent", 8);
  const pixel = setting("Colors", 1) * bits;
  const step = Math.max(1, pixel >> 3);
  const length = Math.ceil((pixel * setting("Columns", 1)) / 8);
  if (!(length > 0)) throw damaged();
  if (kind !== 2) return undoRows(data, length, step);
  if (bits !== 8) throw damaged();
  const result = Buffer.from(data);
  for (let at = 0; at < result.length; at++) {
    if (at % length >= step) result[at] += result[at - step];
  }
  return result;
}

// Before each row there is a byte that says how it is stored, as in a PNG. The last one can be shorter.
function undoRows(data, length, step) {
  const rows = Math.ceil(data.length / (length + 1));
  const result = Buffer.alloc(rows * length);
  let previous = Buffer.alloc(Math.min(length, data.length));
  let size = 0;
  for (let from = 0; from < data.length; from += length + 1) {
    const packed = data.subarray(from + 1, from + 1 + length);
    const row = result.subarray(size, size + packed.length);
    row.set(packed);
    undoFilter(data[from], row, previous, step);
    previous = row;
    size += packed.length;
  }
  return result.subarray(0, size);
}

const RESET = 256;
const STOP = 257;
const LARGEST_TABLE = 4096;

// Each code is a piece that was seen before. The codes get longer as there are more pieces.
function unpackLzw(data, early, limit) {
  const codes = new BitReader(data);
  const parts = [];
  let size = 0;
  let table = firstTable();
  let previous;
  for (;;) {
    const code = codes.read(lzwWidth(table.length + (early ? 1 : 0)));
    if (code === undefined || code === STOP) break;
    if (code === RESET) {
      table = firstTable();
      previous = undefined;
      continue;
    }
    let piece = table[code];
    if (!piece) {
      if (!previous || code !== table.length) break;
      piece = Buffer.concat([previous, previous.subarray(0, 1)]);
    }
    parts.push(piece);
    size += piece.length;
    if (size > limit) throw tooLarge();
    if (previous && table.length < LARGEST_TABLE) table.push(Buffer.concat([previous, piece.subarray(0, 1)]));
    previous = piece;
  }
  return Buffer.concat(parts);
}

// The bytes, and the places of the two codes that are not pieces.
const firstTable = () => [...Array.from({ length: RESET }, (_, byte) => Buffer.from([byte])), undefined, undefined];

function lzwWidth(next) {
  if (next >= 2048) return 12;
  if (next >= 1024) return 11;
  return next >= 512 ? 10 : 9;
}

// Reads numbers of any number of bits, up to 16.
class BitReader {
  #data;
  #at = 0;
  #value = 0;
  #bits = 0;

  constructor(data) {
    this.#data = data;
  }

  // Undefined if there are not enough.
  read(width) {
    while (this.#bits < width && this.#at < this.#data.length) {
      this.#value = ((this.#value << 8) | this.#data[this.#at]) & 0xffffff;
      this.#at++;
      this.#bits += 8;
    }
    if (this.#bits < width) return undefined;
    this.#bits -= width;
    return (this.#value >> this.#bits) & ((1 << width) - 1);
  }
}

// Five letters are a number in base 85 that has four bytes. The last ones can be fewer.
function unpack85(data) {
  const text = data.toString("latin1").replace(/\s/g, "").replace(/^<~/, "").replace(/~.*/s, "");
  const found = [];
  let group = [];
  for (const letter of text) {
    if (letter === "z" && group.length === 0) found.push(0, 0, 0, 0);
    else group.push(letter.charCodeAt(0) - 33);
    if (group.length === 5) {
      found.push(...bytesOf85(group));
      group = [];
    }
  }
  if (group.length > 1) found.push(...bytesOf85(group));
  return Buffer.from(found);
}

function bytesOf85(digits) {
  const all = [...digits, 84, 84, 84].slice(0, 5);
  const value = all.reduce((sum, digit) => sum * 85 + digit, 0);
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) & 255).slice(0, digits.length - 1);
}

function unpackHex(data) {
  const digits = data
    .toString("latin1")
    .replace(/>.*/s, "")
    .replace(/[^\da-f]/gi, "");
  return Buffer.from(digits, "hex");
}

// A number below 128 says how many bytes come next, and one above how many times to repeat the next one.
function unpackRuns(data, limit) {
  const parts = [];
  let size = 0;
  let at = 0;
  while (at < data.length && data[at] !== 128) {
    const count = data[at];
    const isCopy = count < 128;
    const part = isCopy ? data.subarray(at + 1, at + count + 2) : Buffer.alloc(257 - count, data[at + 1]);
    at += isCopy ? count + 2 : 2;
    parts.push(part);
    size += part.length;
    if (size > limit) throw tooLarge();
  }
  return Buffer.concat(parts);
}
