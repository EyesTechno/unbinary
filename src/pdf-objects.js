import { LIMITS } from "./limits.js";
import { damaged, isDamage, tooLarge } from "./pdf-errors.js";
import { undoPacking } from "./pdf-filters.js";
import { END, Lexer } from "./pdf-lexer.js";
import { openLock } from "./pdf-lock.js";
import { Ref, Stream, Text, Word } from "./pdf-values.js";

const IN_TRAILER = ["Root", "Info", "Encrypt", "ID"];

// The objects of a PDF.
export class Pdf {
  #bytes;
  // Where each object is, by its number: { at } in the file, or { list } with the number of the stream that has it.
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
    if (this.#hasGoodTables()) return;
    this.#findObjects();
    if (!this.#hasPages()) throw damaged();
  }

  // Tells if the file is encrypted with an empty password, and what it does not allow.
  get permissions() {
    return this.#lock?.permissions;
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

  // The content of a stream without its compression, or undefined if it is one of images.
  unpack(stream) {
    const filters = this.#settingOf(stream, "Filter", "F").map((filter) => filter?.name);
    const settings = this.#settingOf(stream, "DecodeParms", "DP");
    let { data } = stream;
    for (const [index, filter] of filters.entries()) {
      const setting = (key, normal) => this.find(settings[index], key) ?? normal;
      data = undoPacking(filter, data, setting, Math.max(1, LIMITS.unpackedBytes - this.#unpacked));
      if (!data) return undefined;
      this.#unpacked += data.length;
      if (this.#unpacked > LIMITS.unpackedBytes) throw tooLarge();
    }
    return data;
  }

  // The same, but empty if it is damaged or of images.
  unpackIfGood(stream) {
    try {
      return this.unpack(stream) ?? Buffer.alloc(0);
    } catch (error) {
      if (!isDamage(error)) throw error;
      return Buffer.alloc(0);
    }
  }

  // One value or a list of them, always as a list.
  #settingOf({ dict }, key, short) {
    const value = this.get(dict.get(key) ?? dict.get(short));
    if (Array.isArray(value)) return value.map((item) => this.get(item));
    return value === null ? [] : [value];
  }

  #hasGoodTables() {
    try {
      this.#readTables();
      this.#unlock();
      return this.#hasPages();
    } catch (error) {
      if (!isDamage(error)) throw error;
      return false;
    }
  }

  #hasPages() {
    return this.find(this.trailer, "Root", "Pages") instanceof Map;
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

  // Reads "5 0 obj" and the value after it.
  #readAt(at, number) {
    const lexer = new Lexer(this.#bytes, at);
    const own = lexer.read();
    const generation = lexer.read();
    const start = lexer.read();
    if (own !== number || !(start instanceof Word) || !start.word.startsWith("obj")) throw damaged();
    // "obj" and the value can be together.
    lexer.at -= start.word.length - 3;
    const value = this.#valueAt(lexer);
    return this.#lock && this.#lock.skip !== number ? this.#lock.open(value, number, generation) : value;
  }

  #valueAt(lexer) {
    const value = lexer.read();
    if (value === END || value instanceof Word) return null;
    if (Number.isInteger(value)) {
      const generation = lexer.read();
      const last = lexer.read();
      const isRef = Number.isInteger(generation) && last instanceof Word && last.word === "R";
      return isRef ? new Ref(value, generation) : value;
    }
    if (!(value instanceof Map)) return value;
    lexer.skipSpace();
    const isStream = this.#bytes.toString("latin1", lexer.at, lexer.at + 6) === "stream";
    return isStream ? this.#stream(value, lexer.at + 6) : value;
  }

  #stream(dict, from) {
    const bytes = this.#bytes;
    let start = from;
    if (bytes[start] === 13) start++;
    if (bytes[start] === 10) start++;
    const length = this.get(dict.get("Length"));
    let end = start + length;
    if (!Number.isInteger(length) || length < 0 || !isEndOfStream(bytes, end)) {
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
    const count = this.get(stream.dict.get("N"));
    const first = this.get(stream.dict.get("First"));
    const places = [];
    for (let index = 0; index < count && lexer.at < data.length; index++) places.push([lexer.read(), lexer.read()]);
    for (const [own, offset] of places) {
      const value = new Lexer(data, first + offset).read();
      if (!found.has(own)) found.set(own, value === END || value instanceof Word || value === undefined ? null : value);
    }
    return found;
  }

  // The tables that say where the objects are: the last one, and the ones before that it leads to.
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
      const dict = this.#readTableAt(at);
      if (!dict) throw damaged();
      for (const [key, value] of dict) {
        if (!this.trailer.has(key)) this.trailer.set(key, value);
      }
      pending.push(dict.get("XRefStm"), dict.get("Prev"));
    }
  }

  #readTableAt(at) {
    const lexer = new Lexer(this.#bytes, at);
    const first = lexer.read();
    if (first instanceof Word && first.word === "xref") return this.#readTable(lexer);
    return Number.isInteger(first) ? this.#readTableStream(at, first) : undefined;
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
        this.#addPlace(first + index, kind.word === "n" ? { at } : undefined);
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
    if (!data || !(widths[0] + widths[1] + widths[2] > 0)) return undefined;
    const ranges = dict.get("Index") ?? [0, dict.get("Size")];
    for (const { own, kind, place } of tableEntries(data, widths, ranges)) {
      if (kind === 1) this.#addPlace(own, { at: place });
      else this.#addPlace(own, kind === 2 ? { list: place } : undefined);
    }
    return dict;
  }

  // The tables are read from the last one to the first one, and the last one counts.
  #addPlace(number, place) {
    if (!this.#places.has(number)) this.#places.set(number, place);
  }

  // Without a good table, looks for all the objects in the file.
  #findObjects() {
    this.#places.clear();
    this.#found.clear();
    this.#lists.clear();
    this.#lock = undefined;
    this.#scanned = scan(this.#bytes);
    for (const [number, at] of this.#scanned) this.#places.set(number, { at });
    this.trailer = this.#findTrailers();
    const numbers = [...this.#places.keys()];
    this.#each(numbers, (_, value, type) => {
      if (type !== "XRef") return;
      for (const [key, item] of value.dict) {
        if (IN_TRAILER.includes(key)) this.trailer.set(key, item);
      }
    });
    this.#unlock();
    this.#each(numbers, (number, value, type) => {
      if (type === "ObjStm") this.#addList(number);
      else this.#addRoot(number, value);
    });
  }

  #findTrailers() {
    const trailer = new Map();
    for (const match of this.#bytes.toString("latin1").matchAll(/trailer/g)) {
      const dict = new Lexer(this.#bytes, match.index + 7).read();
      if (!(dict instanceof Map)) continue;
      for (const [key, value] of dict) trailer.set(key, value);
    }
    return trailer;
  }

  // Calls action(number, value, type) for the ones of these objects that are not damaged.
  #each(numbers, action) {
    for (const number of numbers) {
      try {
        const value = this.get(new Ref(number, 0));
        action(number, value, typeOf(value));
      } catch (error) {
        if (!isDamage(error)) throw error;
      }
    }
  }

  // The objects inside this one.
  #addList(number) {
    for (const own of this.#listOf(number).keys()) {
      if (this.#places.has(own)) continue;
      this.#places.set(own, { list: number });
      this.#found.delete(own);
    }
    for (const [own, item] of this.#listOf(number)) this.#addRoot(own, item);
  }

  #addRoot(number, value) {
    if (typeOf(value) === "Catalog" && !this.#hasPages()) this.trailer.set("Root", new Ref(number, 0));
  }
}

function typeOf(value) {
  const dict = value instanceof Stream ? value.dict : value;
  return dict instanceof Map ? dict.get("Type")?.name : undefined;
}

const isEndOfStream = (bytes, at) => at <= bytes.length && /^\s*endstream/.test(bytes.toString("latin1", at, at + 20));

// `widths` says how many bytes each of the three numbers of an object has, and `ranges` which objects they are, as the
// first one and how many, for each group.
function* tableEntries(data, widths, ranges) {
  const size = widths[0] + widths[1] + widths[2];
  let from = 0;
  const next = (width) => {
    let value = 0;
    for (let count = 0; count < width; count++) {
      value = value * 256 + data[from];
      from++;
    }
    return value;
  };
  for (let part = 0; part + 1 < ranges.length; part += 2) {
    for (let item = 0; item < ranges[part + 1] && from + size <= data.length; item++) {
      const kind = widths[0] === 0 ? 1 : next(widths[0]);
      const place = next(widths[1]);
      // How many times it changed, or its place in the list.
      next(widths[2]);
      yield { own: ranges[part] + item, kind, place };
    }
  }
}

// The place of every "5 0 obj" in the file. The last one with each number is the one that counts.
function scan(bytes) {
  const found = new Map();
  for (const { 1: number, index } of bytes.toString("latin1").matchAll(/(?<!\d)(\d{1,10})\s+\d{1,5}\s+obj(?![a-z])/g)) {
    found.set(Number(number), index);
  }
  return found;
}
