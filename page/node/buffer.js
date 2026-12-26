// The part of Buffer that the formats use, for browsers. It gives the same results as the one of Node.js, which
// test/page/node.test.js checks. Another method that a format needs has to be added here.
import { count } from "../memory.js";

const UTF_8 = new TextDecoder("utf-8", { ignoreBOM: true });
const STRICT = new TextDecoder("utf-8", { fatal: true });
const ENCODER = new TextEncoder();
const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0"));
const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const DIGITS = new Map([...BASE64, "-", "_"].map((letter, value) => [letter, value > 63 ? value - 2 : value]));
// More arguments than this do not fit in one call.
const PIECE = 8192;

const scratch = new DataView(new ArrayBuffer(8));

export class Buffer extends Uint8Array {
  static from(value, encoding = "utf8") {
    if (typeof value !== "string") return new Buffer(value);
    if (encoding === "utf8") return view(ENCODER.encode(value));
    if (encoding === "latin1") return new Buffer(value.length).map((_, at) => value.charCodeAt(at));
    if (encoding === "hex") return fromHex(value);
    if (encoding === "base64") return fromBase64(value);
    throw unknown(encoding);
  }

  static alloc(size, value = 0) {
    return new Buffer(size).fill(value);
  }

  static concat(parts) {
    const result = new Buffer(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
      result.set(part, at);
      at += part.length;
    }
    return result;
  }

  static byteLength(value) {
    return typeof value === "string" ? ENCODER.encode(value).length : value.byteLength;
  }

  toString(encoding = "utf8", from = 0, to = this.length) {
    const part = this.subarray(Math.max(0, from), Math.max(0, from, to));
    if (encoding === "utf8") return count(UTF_8.decode(part));
    if (encoding === "latin1") return count(textOf(part));
    if (encoding === "utf16le") return count(textOf(lettersOf(part)));
    if (encoding === "hex") return Array.from(part, (byte) => HEX[byte]).join("");
    if (encoding === "base64") return toBase64(part);
    throw unknown(encoding);
  }

  // Like the one of Node.js, and not like the one of Uint8Array, this does not copy.
  slice(from, to) {
    return this.subarray(from, to);
  }

  equals(other) {
    if (this.length !== other.length) return false;
    for (let at = 0; at < this.length; at++) if (this[at] !== other[at]) return false;
    return true;
  }

  copy(target, to = 0, from = 0, end = this.length) {
    const part = this.subarray(from, Math.min(end, from + Math.max(0, target.length - to)));
    target.set(part, to);
    return part.length;
  }

  indexOf(value, from = 0) {
    if (typeof value === "number") return super.indexOf(value, from);
    const wanted = typeof value === "string" ? ENCODER.encode(value) : value;
    const last = this.length - wanted.length;
    let at = from < 0 ? Math.max(0, this.length + from) : from;
    if (wanted.length === 0) return Math.min(at, this.length);
    for (at = super.indexOf(wanted[0], at); at !== -1 && at <= last; at = super.indexOf(wanted[0], at + 1)) {
      if (startsAt(this, wanted, at)) return at;
    }
    return -1;
  }

  lastIndexOf(value, from = this.length) {
    if (typeof value === "number") return super.lastIndexOf(value, from);
    const wanted = typeof value === "string" ? ENCODER.encode(value) : value;
    for (let at = Math.min(from, this.length - wanted.length); at >= 0; at--) if (startsAt(this, wanted, at)) return at;
    return -1;
  }

  includes(value, from) {
    return this.indexOf(value, from) !== -1;
  }

  swap16() {
    if (this.length % 2 !== 0) throw new RangeError("Buffer size must be a multiple of 16-bits");
    for (let at = 0; at < this.length; at += 2) [this[at], this[at + 1]] = [this[at + 1], this[at]];
    return this;
  }

  readUInt8(at = 0) {
    check(this, at, 1);
    return this[at];
  }

  readUInt16LE(at = 0) {
    check(this, at, 2);
    return this[at] | (this[at + 1] << 8);
  }

  readUInt16BE(at = 0) {
    check(this, at, 2);
    return (this[at] << 8) | this[at + 1];
  }

  readUInt32LE(at = 0) {
    return this.readInt32LE(at) >>> 0;
  }

  readUInt32BE(at = 0) {
    return this.readInt32BE(at) >>> 0;
  }

  readInt16LE(at = 0) {
    return (this.readUInt16LE(at) << 16) >> 16;
  }

  readInt16BE(at = 0) {
    return (this.readUInt16BE(at) << 16) >> 16;
  }

  readInt32LE(at = 0) {
    check(this, at, 4);
    return this[at] | (this[at + 1] << 8) | (this[at + 2] << 16) | (this[at + 3] << 24);
  }

  readInt32BE(at = 0) {
    check(this, at, 4);
    return (this[at] << 24) | (this[at + 1] << 16) | (this[at + 2] << 8) | this[at + 3];
  }

  readUIntBE(at, size) {
    if (!(size >= 1 && size <= 6)) throw outOfRange();
    check(this, at, size);
    let value = 0;
    for (let index = 0; index < size; index++) value = value * 256 + this[at + index];
    return value;
  }

  readBigUInt64LE(at = 0) {
    return (BigInt(this.readUInt32LE(at + 4)) << 32n) | BigInt(this.readUInt32LE(at));
  }

  readBigUInt64BE(at = 0) {
    return (BigInt(this.readUInt32BE(at)) << 32n) | BigInt(this.readUInt32BE(at + 4));
  }

  readBigInt64BE(at = 0) {
    return BigInt.asIntN(64, this.readBigUInt64BE(at));
  }

  readFloatBE(at = 0) {
    scratch.setInt32(0, this.readInt32BE(at));
    return scratch.getFloat32(0);
  }

  readDoubleBE(at = 0) {
    scratch.setInt32(4, this.readInt32BE(at + 4));
    scratch.setInt32(0, this.readInt32BE(at));
    return scratch.getFloat64(0);
  }

  readDoubleLE(at = 0) {
    scratch.setInt32(0, this.readInt32LE(at + 4));
    scratch.setInt32(4, this.readInt32LE(at));
    return scratch.getFloat64(0);
  }

  writeInt32LE(value, at = 0) {
    check(this, at, 4);
    for (let index = 0; index < 4; index++) this[at + index] = value >> (index * 8);
    return at + 4;
  }

  writeUInt16BE(value, at = 0) {
    check(this, at, 2);
    this[at] = value >> 8;
    this[at + 1] = value;
    return at + 2;
  }
}

export function isUtf8(bytes) {
  try {
    STRICT.decode(bytes);
    return true;
  } catch {
    return false;
  }
}

const unknown = (encoding) => new TypeError(`Unknown encoding: ${encoding}`);
const outOfRange = () => new RangeError("The value is out of range");
const view = (bytes) => new Buffer(bytes.buffer, bytes.byteOffset, bytes.length);

function check(bytes, at, size) {
  if (typeof at !== "number") throw new TypeError("The offset has to be a number");
  if (!(at >= 0 && at + size <= bytes.length) || !Number.isInteger(at)) throw outOfRange();
}

function startsAt(bytes, wanted, at) {
  for (let index = 0; index < wanted.length; index++) if (bytes[at + index] !== wanted[index]) return false;
  return true;
}

// Halves of letters stay as they are, which a TextDecoder would replace.
function lettersOf(bytes) {
  const letters = new Uint16Array(bytes.length >> 1);
  for (let at = 0; at < letters.length; at++) letters[at] = bytes[at * 2] | (bytes[at * 2 + 1] << 8);
  return letters;
}

function textOf(codes) {
  if (codes.length <= PIECE) return String.fromCharCode.apply(undefined, codes);
  const pieces = [];
  for (let at = 0; at < codes.length; at += PIECE)
    pieces.push(String.fromCharCode.apply(undefined, codes.subarray(at, at + PIECE)));
  return pieces.join("");
}

// Both stop or skip where Node.js does, and never throw.
function fromHex(text) {
  const bytes = new Buffer(text.length >> 1);
  for (let at = 0; at < bytes.length; at++) {
    const pair = text.slice(at * 2, at * 2 + 2);
    if (!/^[\da-f]{2}$/i.test(pair)) return bytes.subarray(0, at);
    bytes[at] = Number.parseInt(pair, 16);
  }
  return bytes;
}

function fromBase64(text) {
  const found = [];
  let [value, bits] = [0, 0];
  for (const letter of text) {
    if (letter === "=") break;
    const digit = DIGITS.get(letter);
    if (digit === undefined) continue;
    value = ((value << 6) | digit) & 0xffff;
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    found.push((value >> bits) & 255);
  }
  return new Buffer(found);
}

function toBase64(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 3) {
    const value = (bytes[at] << 16) | (bytes[at + 1] << 8) | bytes[at + 2];
    for (let index = 0; index < 4; index++)
      text += at + index > bytes.length ? "=" : BASE64[(value >> (18 - index * 6)) & 63];
  }
  return text;
}

// Formats use it without an import, as in Node.js. This file has to be the first one that loads.
globalThis.Buffer ??= Buffer;
if (globalThis.Buffer === Buffer) {
  globalThis.TextDecoder = class extends TextDecoder {
    decode(...values) {
      return count(super.decode(...values));
    }
  };
}
