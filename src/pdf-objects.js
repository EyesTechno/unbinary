import { inflateSync, constants } from "node:zlib";
import { LIMITS, Unreadable } from "./limits.js";
import { openLock } from "./pdf-lock.js";

// The objects of a PDF. Dictionaries are a Map, and lists an array.

const SPACE = new Set([0, 9, 10, 12, 13, 32]);
const DELIMITER = new Set([...SPACE, ...Buffer.from("()<>[]{}/%")]);
const ESCAPES = { n: 10, r: 13, t: 9, b: 8, f: 12 };

export class Name {
  constructor(name) {
    this.name = name;
  }
}
// Its bytes can be text in several encodings, or anything else.
export class Text {
  constructor(bytes) {
    this.bytes = bytes;
  }
}
// An object that is in another place, by its number.
export class Ref {
  constructor(number, generation) {
    this.number = number;
    this.generation = generation;
  }
}
// Data with its dictionary, which says how it is packed.
export class Stream {
  constructor(dict, data) {
    this.dict = dict;
    this.data = data;
  }
}
// A word that is not a value, such as "obj" or an instruction to draw.
export class Word {
  constructor(word) {
    this.word = word;
  }
}
const END = Symbol("end");

export class Lexer {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  skipSpace() {
    const { bytes } = this;
    for (;;) {
      while (SPACE.has(bytes[this.at])) this.at++;
      if (bytes[this.at] !== 0x25) return;
      while (this.at < bytes.length && bytes[this.at] !== 10 && bytes[this.at] !== 13) this.at++;
    }
  }

  // The next value or word, or undefined at the end.
  read(depth = 0) {
    if (depth > LIMITS.depth) throw new Unreadable("it is nested too deeply");
    this.skipSpace();
    const { bytes } = this;
    if (this.at >= bytes.length) return undefined;
    const byte = bytes[this.at];
    if (byte === 0x2f) return this.#name();
    if (byte === 0x28) return this.#text();
    if (byte === 0x3c) {
      if (bytes[this.at + 1] !== 0x3c) return this.#hexText();
      this.at += 2;
      return this.#dictionary(depth);
    }
    if (byte === 0x5b) {
      this.at++;
      return this.#list(depth);
    }
    if (byte === 0x5d || byte === 0x7b || byte === 0x7d || byte === 0x29) {
      this.at++;
      return byte === 0x5d ? END : new Word(String.fromCharCode(byte));
    }
    if (byte === 0x3e) {
      this.at += bytes[this.at + 1] === 0x3e ? 2 : 1;
      return END;
    }
    const start = this.at;
    while (this.at < bytes.length && !DELIMITER.has(bytes[this.at])) this.at++;
    const word = bytes.toString("latin1", start, this.at);
    if ((byte >= 0x30 && byte <= 0x39) || byte === 0x2b || byte === 0x2d || byte === 0x2e) return toNumber(word);
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    return new Word(word);
  }

  #name() {
    const { bytes } = this;
    const start = ++this.at;
    while (this.at < bytes.length && !DELIMITER.has(bytes[this.at])) this.at++;
    const raw = bytes.toString("latin1", start, this.at);
    return new Name(raw.includes("#") ? raw.replace(/#([\da-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))) : raw);
  }

  #text() {
    const { bytes } = this;
    const found = [];
    let depth = 1;
    this.at++;
    while (this.at < bytes.length) {
      const byte = bytes[this.at++];
      if (byte === 0x28) depth++;
      else if (byte === 0x29 && --depth === 0) break;
      if (byte === 13) {
        if (bytes[this.at] === 10) this.at++;
        found.push(10);
      } else if (byte !== 0x5c) found.push(byte);
      else {
        const next = bytes[this.at++];
        const letter = String.fromCharCode(next);
        if (next >= 0x30 && next <= 0x37) {
          let value = next - 0x30;
          for (let count = 0; count < 2 && bytes[this.at] >= 0x30 && bytes[this.at] <= 0x37; count++) value = value * 8 + bytes[this.at++] - 0x30;
          found.push(value & 255);
        } else if (Object.hasOwn(ESCAPES, letter)) found.push(ESCAPES[letter]);
        else if (next === 13) {
          if (bytes[this.at] === 10) this.at++;
        } else if (next !== 10 && next !== undefined) found.push(next);
      }
    }
    return new Text(Buffer.from(found));
  }

  #hexText() {
    const end = this.bytes.indexOf(0x3e, this.at);
    const stop = end === -1 ? this.bytes.length : end;
    const digits = this.bytes.toString("latin1", this.at + 1, stop).replace(/[^\da-f]/gi, "");
    this.at = stop + 1;
    return new Text(Buffer.from(digits.length % 2 ? `${digits}0` : digits, "hex"));
  }

  #list(depth) {
    const items = [];
    for (let item = this.read(depth + 1); item !== END && item !== undefined; item = this.read(depth + 1)) pushValue(items, item);
    return items;
  }

  #dictionary(depth) {
    const items = this.#list(depth);
    const found = new Map();
    for (let at = 0; at < items.length; at++) {
      if (!(items[at] instanceof Name)) continue;
      const value = items[at + 1];
      if (value !== undefined && !found.has(items[at].name)) found.set(items[at].name, value);
      at++;
    }
    return found;
  }
}

// "5 0 R" is three values that make one.
function pushValue(items, item) {
  if (item instanceof Word) {
    if (item.word === "R" && Number.isInteger(items.at(-1)) && Number.isInteger(items.at(-2))) {
      const [number, generation] = items.splice(-2);
      items.push(new Ref(number, generation));
    }
    return;
  }
  items.push(item);
}

function toNumber(word) {
  const value = Number(word);
  if (!Number.isNaN(value)) return value;
  // Some programs write "--5" or "1.2.3" or "12-34".
  return Number.parseFloat(word.replace(/^-+/, "-").replace(/(?<=\d)-.*/, "")) || 0;
}

export class Pdf {
  #bytes;
  #places = new Map();
  #found = new Map();
  #lists = new Map();
  #scanned;
  #lock;
  #unpacked = 0;
  trailer = new Map();

  constructor(bytes) {
    // Some files have something before the start, and positions count from there.
    const start = bytes.subarray(0, 1024).indexOf("%PDF-");
    this.#bytes = start > 0 ? bytes.subarray(start) : bytes;
    let isGood = false;
    try {
      this.#readTables();
      this.#unlock();
      isGood = this.#hasPages();
    } catch (error) {
      if (!isDamage(error)) throw error;
    }
    if (!isGood) {
      this.#findObjects();
      if (!this.#hasPages()) throw damaged();
    }
  }

  // Tells if the file is encrypted with an empty password, and what it does not allow.
  get permissions() {
    return this.#lock?.permissions;
  }

  #unlock() {
    const ref = this.trailer.get("Encrypt");
    const values = this.get(ref);
    if (!(values instanceof Map)) return;
    const id = this.find(this.trailer, "ID", 0);
    const own = new Map([...values].map(([key, value]) => [key, this.get(value)]));
    this.#lock = openLock(own, id instanceof Text ? id.bytes : Buffer.alloc(0), (...path) => this.find(...path));
    // These are not encrypted, because they say how to open the rest.
    this.#lock.skip = ref instanceof Ref ? ref.number : undefined;
    this.#found.clear();
    this.#lists.clear();
  }

  // The value itself, if it is in another place.
  get(value) {
    let current = value;
    for (let count = 0; current instanceof Ref; count++) {
      if (count > 20) return null;
      current = this.#object(current.number);
    }
    return current ?? null;
  }

  // What is inside a value by following names and places in lists, or undefined.
  find(value, ...path) {
    let current = this.get(value);
    for (const step of path) {
      if (current instanceof Stream) current = current.dict;
      if (current instanceof Map) current = this.get(current.get(step));
      else if (Array.isArray(current)) current = this.get(current[step]);
      else return undefined;
    }
    return current ?? undefined;
  }

  // The items of a list, without the ones that are not there.
  list(value, ...path) {
    const found = this.find(value, ...path);
    return Array.isArray(found) ? found.map((item) => this.get(item)).filter((item) => item !== null) : [];
  }

  #hasPages() {
    return this.find(this.trailer, "Root", "Pages") instanceof Map;
  }

  #object(number) {
    if (this.#found.has(number)) return this.#found.get(number);
    // If it needs itself, there is nothing.
    this.#found.set(number, null);
    const place = this.#places.get(number);
    let value = null;
    if (place?.list !== undefined) value = this.#listOf(place.list)?.get(number) ?? null;
    else if (place) value = this.#readFrom(place.at, number);
    this.#found.set(number, value);
    return value;
  }

  // Some tables have places that are wrong, but the object is somewhere.
  #readFrom(at, number) {
    try {
      return this.#readAt(at, number);
    } catch (error) {
      if (!isDamage(error)) throw error;
      this.#scanned ??= scan(this.#bytes);
      const real = this.#scanned.get(number);
      return real === undefined || real === at ? null : this.#readAt(real, number);
    }
  }

  #readAt(at, number) {
    const lexer = new Lexer(this.#bytes, at);
    const [own, generation, word] = [lexer.read(), lexer.read(), lexer.read()];
    if (own !== number || !(word instanceof Word) || !word.word.startsWith("obj")) throw damaged();
    // "obj" and the value can be together.
    if (word.word.length > 3) lexer.at -= word.word.length - 3;
    let value = lexer.read();
    if (value === END || value instanceof Word) return null;
    if (Number.isInteger(value)) {
      const after = lexer.at;
      const second = lexer.read();
      const third = lexer.read();
      if (Number.isInteger(second) && third instanceof Word && third.word === "R") value = new Ref(value, second);
      else lexer.at = after;
    }
    if (value instanceof Map) {
      lexer.skipSpace();
      if (this.#bytes.toString("latin1", lexer.at, lexer.at + 6) === "stream") value = this.#stream(value, lexer.at + 6);
    }
    return this.#lock && this.#lock.skip !== number ? this.#lock.open(value, number, generation) : value;
  }

  #stream(dict, from) {
    const bytes = this.#bytes;
    let start = from;
    if (bytes[start] === 13) start++;
    if (bytes[start] === 10) start++;
    const length = this.get(dict.get("Length"));
    let end = start + length;
    const isRight = Number.isInteger(length) && length >= 0 && end <= bytes.length && /^\s*endstream/.test(bytes.toString("latin1", end, end + 20));
    if (!isRight) {
      end = bytes.indexOf("endstream", start);
      if (end === -1) end = bytes.length;
      if (bytes[end - 1] === 10) end--;
      if (bytes[end - 1] === 13) end--;
    }
    return new Stream(dict, bytes.subarray(start, Math.max(start, end)));
  }

  // Objects can be packed together inside a stream.
  #listOf(number) {
    if (this.#lists.has(number)) return this.#lists.get(number);
    const found = new Map();
    this.#lists.set(number, found);
    const stream = this.get(new Ref(number, 0));
    if (!(stream instanceof Stream)) return found;
    const data = this.unpack(stream);
    if (!data) return found;
    const lexer = new Lexer(data);
    const [count, first] = [this.get(stream.dict.get("N")), this.get(stream.dict.get("First"))];
    const places = [];
    for (let index = 0; index < count && lexer.at < data.length; index++) places.push([lexer.read(), lexer.read()]);
    for (const [own, offset] of places) {
      const items = new Lexer(data, first + offset);
      const value = items.read();
      if (!found.has(own)) found.set(own, value === END || value instanceof Word || value === undefined ? null : value);
    }
    return found;
  }

  #readTables() {
    const bytes = this.#bytes;
    const tail = bytes.lastIndexOf("startxref");
    if (tail === -1) throw damaged();
    const pending = [new Lexer(bytes, tail + 9).read()];
    const seen = new Set();
    while (pending.length > 0) {
      const at = pending.shift();
      if (!Number.isInteger(at) || at < 0 || at >= bytes.length || seen.has(at)) continue;
      seen.add(at);
      const lexer = new Lexer(bytes, at);
      const first = lexer.read();
      let dict;
      if (first instanceof Word && first.word === "xref") dict = this.#readTable(lexer);
      else if (Number.isInteger(first)) dict = this.#readTableStream(at, first);
      if (!dict) throw damaged();
      for (const [key, value] of dict) if (!this.trailer.has(key)) this.trailer.set(key, value);
      pending.push(dict.get("XRefStm"), dict.get("Prev"));
    }
  }

  #readTable(lexer) {
    for (;;) {
      const first = lexer.read();
      if (first instanceof Word && first.word === "trailer") {
        const dict = lexer.read();
        return dict instanceof Map ? dict : undefined;
      }
      const count = lexer.read();
      if (!Number.isInteger(first) || !Number.isInteger(count)) return undefined;
      for (let index = 0; index < count; index++) {
        const [at, , kind] = [lexer.read(), lexer.read(), lexer.read()];
        if (!(kind instanceof Word)) return undefined;
        if (!this.#places.has(first + index)) this.#places.set(first + index, kind.word === "n" ? { at } : undefined);
      }
    }
  }

  #readTableStream(at, number) {
    const stream = this.#readAt(at, number);
    if (!(stream instanceof Stream)) return undefined;
    const { dict } = stream;
    const widths = dict.get("W");
    if (!Array.isArray(widths)) return undefined;
    const data = this.unpack(stream);
    if (!data) return undefined;
    const index = dict.get("Index") ?? [0, dict.get("Size")];
    const size = widths[0] + widths[1] + widths[2];
    if (!(size > 0)) return undefined;
    let from = 0;
    const field = (width) => {
      let value = 0;
      for (let count = 0; count < width; count++) value = value * 256 + data[from++];
      return value;
    };
    for (let part = 0; part + 1 < index.length; part += 2) {
      for (let item = 0; item < index[part + 1] && from + size <= data.length; item++) {
        const kind = widths[0] === 0 ? 1 : field(widths[0]);
        const [second] = [field(widths[1]), field(widths[2])];
        const own = index[part] + item;
        if (!this.#places.has(own)) this.#places.set(own, kind === 1 ? { at: second } : kind === 2 ? { list: second } : undefined);
      }
    }
    return dict;
  }

  // Without a good table, looks for all the objects in the file.
  #findObjects() {
    const source = this.#bytes.toString("latin1");
    this.#places.clear();
    this.#found.clear();
    this.#lists.clear();
    const trailer = new Map();
    this.#scanned = scan(this.#bytes);
    for (const [number, at] of this.#scanned) this.#places.set(number, { at });
    for (const match of source.matchAll(/trailer/g)) {
      const dict = new Lexer(this.#bytes, match.index + 7).read();
      if (dict instanceof Map) for (const [key, value] of dict) trailer.set(key, value);
    }
    this.trailer = trailer;
    this.#lock = undefined;
    const numbers = [...this.#places.keys()];
    const typeOf = (value) => (value instanceof Stream ? value.dict : value instanceof Map ? value : new Map()).get("Type")?.name;
    const each = (action) => {
      for (const number of numbers) {
        try {
          const value = this.get(new Ref(number, 0));
          action(number, value, typeOf(value));
        } catch (error) {
          if (!isDamage(error)) throw error;
        }
      }
    };
    each((_, value, type) => {
      if (type !== "XRef") return;
      for (const [key, item] of value.dict) if (["Root", "Info", "Encrypt", "ID"].includes(key)) trailer.set(key, item);
    });
    this.#unlock();
    const addRoot = (number, value) => typeOf(value) === "Catalog" && !this.#hasPages() && trailer.set("Root", new Ref(number, 0));
    each((number, value, type) => {
      if (type === "ObjStm") {
        for (const own of this.#listOf(number).keys()) {
          if (this.#places.has(own)) continue;
          this.#places.set(own, { list: number });
          this.#found.delete(own);
        }
        for (const [own, item] of this.#listOf(number)) addRoot(own, item);
      } else addRoot(number, value);
    });
  }

  // The content of a stream without its compression, or undefined if it is one of images.
  unpack(stream) {
    const list = (key, short) => {
      const value = this.get(stream.dict.get(key) ?? stream.dict.get(short));
      return Array.isArray(value) ? value.map((item) => this.get(item)) : value === null ? [] : [value];
    };
    const filters = list("Filter", "F").map((filter) => filter?.name);
    const settings = list("DecodeParms", "DP");
    let { data } = stream;
    for (const [index, filter] of filters.entries()) {
      const number = (key, normal) => this.find(settings[index], key) ?? normal;
      if (filter === "FlateDecode" || filter === "Fl") data = predict(inflate(data, this.#left()), number);
      else if (filter === "LZWDecode" || filter === "LZW") data = predict(unpackLzw(data, number("EarlyChange", 1), this.#left()), number);
      else if (filter === "ASCII85Decode" || filter === "A85") data = unpack85(data);
      else if (filter === "ASCIIHexDecode" || filter === "AHx") data = Buffer.from(data.toString("latin1").replace(/>.*/s, "").replace(/[^\da-f]/gi, ""), "hex");
      else if (filter === "RunLengthDecode" || filter === "RL") data = unpackRuns(data, this.#left());
      else if (filter !== "Crypt") return undefined;
      this.#unpacked += data.length;
      if (this.#unpacked > LIMITS.unpackedBytes) throw tooLarge();
    }
    return data;
  }

  #left() {
    return Math.max(1, LIMITS.unpackedBytes - this.#unpacked);
  }
}

// The place of every "5 0 obj" in the file. The last one with each number is the one that counts.
function scan(bytes) {
  const found = new Map();
  for (const match of bytes.toString("latin1").matchAll(/(?<!\d)(\d{1,10})\s+\d{1,5}\s+obj(?![a-z])/g)) found.set(Number(match[1]), match.index);
  return found;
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
function predict(data, number) {
  const kind = number("Predictor", 1);
  if (kind < 2) return data;
  const [colors, bits, columns] = [number("Colors", 1), number("BitsPerComponent", 8), number("Columns", 1)];
  const step = Math.max(1, (colors * bits) >> 3);
  const length = Math.ceil((colors * bits * columns) / 8);
  if (!(length > 0)) throw damaged();
  if (kind === 2) {
    if (bits !== 8) throw damaged();
    const copy = Buffer.from(data);
    for (let at = 0; at < copy.length; at++) if (at % length >= step) copy[at] += copy[at - step];
    return copy;
  }
  const rows = Math.ceil(data.length / (length + 1));
  const result = Buffer.alloc(rows * length);
  let size = 0;
  for (let row = 0; row < rows; row++) {
    const from = row * (length + 1);
    const type = data[from];
    const count = Math.min(length, data.length - from - 1);
    const start = row * length;
    for (let index = 0; index < count; index++) {
      const a = index < step ? 0 : result[start + index - step];
      const b = row === 0 ? 0 : result[start + index - length];
      const c = row === 0 || index < step ? 0 : result[start + index - length - step];
      let more = 0;
      if (type === 1) more = a;
      else if (type === 2) more = b;
      else if (type === 3) more = (a + b) >> 1;
      else if (type === 4) {
        const [toA, toB, toC] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        more = toA <= toB && toA <= toC ? a : toB <= toC ? b : c;
      }
      result[start + index] = data[from + 1 + index] + more;
    }
    size += count;
  }
  return result.subarray(0, size);
}

function unpackLzw(data, early, limit) {
  const parts = [];
  let size = 0;
  let table = [];
  let width = 9;
  let previous;
  let [bits, value, at] = [0, 0, 0];
  const reset = () => {
    table = Array.from({ length: 258 }, (_, index) => (index < 256 ? Buffer.from([index]) : undefined));
    width = 9;
    previous = undefined;
  };
  reset();
  for (;;) {
    while (bits < width && at < data.length) {
      value = ((value << 8) | data[at++]) & 0xffffff;
      bits += 8;
    }
    if (bits < width) break;
    const code = (value >> (bits - width)) & ((1 << width) - 1);
    bits -= width;
    if (code === 257) break;
    if (code === 256) {
      reset();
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
    if (previous && table.length < 4096) table.push(Buffer.concat([previous, piece.subarray(0, 1)]));
    previous = piece;
    const next = table.length + (early ? 1 : 0);
    width = next >= 2048 ? 12 : next >= 1024 ? 11 : next >= 512 ? 10 : 9;
  }
  return Buffer.concat(parts);
}

function unpack85(data) {
  const text = data.toString("latin1").replace(/\s/g, "").replace(/^<~/, "").replace(/~.*/s, "");
  const found = [];
  let group = [];
  const flush = () => {
    const count = group.length;
    if (count < 2) return;
    while (group.length < 5) group.push(84);
    const value = group.reduce((sum, digit) => sum * 85 + digit, 0);
    found.push(...[24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) & 255).slice(0, count - 1));
    group = [];
  };
  for (const letter of text) {
    if (letter === "z" && group.length === 0) found.push(0, 0, 0, 0);
    else {
      group.push(letter.charCodeAt(0) - 33);
      if (group.length === 5) flush();
    }
  }
  flush();
  return Buffer.from(found);
}

function unpackRuns(data, limit) {
  const parts = [];
  let size = 0;
  for (let at = 0; at < data.length && data[at] !== 128; ) {
    const count = data[at++];
    const part = count < 128 ? data.subarray(at, at + count + 1) : Buffer.alloc(257 - count, data[at]);
    at += count < 128 ? count + 1 : 1;
    parts.push(part);
    size += part.length;
    if (size > limit) throw tooLarge();
  }
  return Buffer.concat(parts);
}

class TooLarge extends Unreadable {}
// Without a damaged part, the rest can still be shown. The limits are for the whole file.
export const isDamage = (error) => (error instanceof Unreadable && !(error instanceof TooLarge)) || error instanceof RangeError;
export const tooMuchText = () => new TooLarge("it has too much text");
const damaged = () => new Unreadable("the PDF is damaged");
const tooLarge = () => new TooLarge("its content is too large once unpacked");
