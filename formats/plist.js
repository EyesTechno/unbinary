import { archiveLines, isArchive } from "../src/archive.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { compareTexts } from "../src/order.js";

const TRAILER = 32;
// Seconds between 1970, where JavaScript starts to count, and 2001, where property lists do.
const EPOCH = 978_307_200;
const UTF_16 = new TextDecoder("utf-16be", { ignoreBOM: true });

export default {
  id: "plist",
  title: "Property list",
  extensions: ["plist", "webloc"],

  matches: ({ bytes }) => bytes.toString("latin1", 0, 8) === "bplist00" && bytes.length >= 8 + TRAILER,

  // The same XML as `plutil -convert xml1`, so a file saved as XML before and as binary now is easy to compare.
  *lines({ bytes }) {
    const plist = openPlist(bytes);
    if (isArchive(plist)) {
      yield* archiveLines(plist);
      return;
    }
    yield '<?xml version="1.0" encoding="UTF-8"?>';
    yield '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">';
    yield '<plist version="1.0">';
    yield* write(plist.readObject, plist.top, 0);
    yield "</plist>";
  },
};

function* write(readObject, index, depth) {
  if (depth > LIMITS.depth) throw new Unreadable("it is nested too deeply");
  const { type, value } = readObject(index);
  const tabs = "\t".repeat(depth);
  if (type === "array" || type === "dict") {
    if (value.length === 0) {
      yield `${tabs}<${type}/>`;
      return;
    }
    yield `${tabs}<${type}>`;
    yield* type === "array" ? writeItems(readObject, value, depth + 1) : writePairs(readObject, value, depth + 1);
    yield `${tabs}</${type}>`;
  } else if (type === "data") yield* writeData(value, depth);
  else if (type === "bool") yield `${tabs}<${value}/>`;
  else if (type === "uid") {
    yield `${tabs}<dict>`;
    yield `${tabs}\t<key>CF$UID</key>`;
    yield `${tabs}\t<integer>${value}</integer>`;
    yield `${tabs}</dict>`;
  } else yield* `${tabs}<${type}>${escape(value)}</${type}>`.split("\n");
}

function* writeItems(readObject, items, depth) {
  for (const item of items) yield* write(readObject, item, depth);
}

function* writePairs(readObject, pairs, depth) {
  for (const [name, item] of pairs) {
    yield* `${"\t".repeat(depth)}<key>${escape(name)}</key>`.split("\n");
    yield* write(readObject, item, depth);
  }
}

function* writeData(value, depth) {
  const tabs = "\t".repeat(depth);
  yield `${tabs}<data>`;
  // As wide as plutil does it: 76 columns, with 8 for each tab. Four letters are three bytes.
  const groups = Math.max(1, Math.floor((76 - depth * 8) / 4));
  for (let at = 0; at < value.length; at += groups * 3) yield tabs + value.toString("base64", at, at + groups * 3);
  yield `${tabs}</data>`;
}

function openPlist(bytes) {
  const objects = new Objects(bytes);
  return { readObject: (index) => objects.read(index), top: objects.top };
}

// What the first four bits of an object say.
const KIND = { constant: 0, integer: 1, real: 2, date: 3, data: 4, ascii: 5, utf16: 6, uid: 8, array: 10, dict: 13 };
const FALSE = 8;
const TRUE = 9;
// The size does not fit in the other four bits, and comes after them.
const LONG = 15;

class Objects {
  top;
  #bytes;
  // Where the objects end, and after them their places start.
  #end;
  #places;
  #count;
  #placeSize;
  #referenceSize;

  constructor(bytes) {
    this.#bytes = bytes;
    this.#end = bytes.length - TRAILER;
    this.#placeSize = bytes[this.#end + 6];
    this.#referenceSize = bytes[this.#end + 7];
    this.#count = Number(bytes.readBigUInt64BE(this.#end + 8));
    this.top = Number(bytes.readBigUInt64BE(this.#end + 16));
    this.#places = Number(bytes.readBigUInt64BE(this.#end + 24));
    if (this.#places + this.#count * this.#placeSize > this.#end) throw damaged();
  }

  // Gives { type, value }. The value of an array or a dictionary has the numbers of other objects.
  read(index) {
    const { kind, size, at } = this.#start(index);
    if (kind === KIND.constant && (size === FALSE || size === TRUE)) return { type: "bool", value: size === TRUE };
    if (kind === KIND.integer && size <= 4) return { type: "integer", value: this.#signed(at, 2 ** size) };
    if (kind === KIND.real && (size === 2 || size === 3)) {
      const number = size === 2 ? this.#slice(at, 4).readFloatBE() : this.#slice(at, 8).readDoubleBE();
      return { type: "real", value: formatReal(number), real: number };
    }
    if (kind === KIND.date && size === 3) return { type: "date", value: formatDate(this.#slice(at, 8).readDoubleBE()) };
    if (kind === KIND.uid) return { type: "uid", value: String(this.#integer(at, size + 1)) };
    return this.#readLong(kind, size, at);
  }

  // The ones that can be of any size.
  #readLong(kind, short, start) {
    const { size, at } = short === LONG ? this.#longSize(start) : { size: short, at: start };
    if (kind === KIND.data) return { type: "data", value: this.#slice(at, size) };
    if (kind === KIND.ascii) return { type: "string", value: this.#slice(at, size).toString("latin1") };
    if (kind === KIND.utf16) return { type: "string", value: UTF_16.decode(this.#slice(at, size * 2)) };
    if (kind === KIND.array) return { type: "array", value: this.#references(at, size) };
    if (kind !== KIND.dict) throw damaged();
    const references = this.#references(at, size * 2);
    const pairs = references.slice(0, size).map((name, item) => [this.#readName(name), references[size + item]]);
    // The order in the file changes from one save to the next.
    return { type: "dict", value: pairs.sort(([a], [b]) => compareTexts(a, b)) };
  }

  // Names are always text. Without this, a dictionary could be its own name, forever.
  #readName(index) {
    const { kind } = this.#start(index);
    if (kind !== KIND.ascii && kind !== KIND.utf16) throw damaged();
    return this.read(index).value;
  }

  #start(index) {
    if (index >= this.#count) throw damaged();
    const at = Number(this.#integer(this.#places + index * this.#placeSize, this.#placeSize));
    const [byte] = this.#slice(at, 1);
    return { kind: byte >> 4, size: byte & 0xf, at: at + 1 };
  }

  #longSize(at) {
    const length = 2 ** (this.#slice(at, 1)[0] & 0xf);
    return { size: Number(this.#integer(at + 1, length)), at: at + 1 + length };
  }

  #references(at, count) {
    const size = this.#referenceSize;
    this.#slice(at, count * size);
    return Array.from({ length: count }, (_, item) => Number(this.#integer(at + item * size, size)));
  }

  // Only the ones of 8 and 16 bytes have a sign.
  #signed(at, length) {
    const value = this.#integer(at, length);
    return String(length < 8 ? value : BigInt.asIntN(length * 8, value));
  }

  #integer(at, size) {
    return BigInt(`0x${this.#slice(at, size).toString("hex") || "0"}`);
  }

  #slice(at, length) {
    if (at < 8 || at + length > this.#end) throw damaged();
    return this.#bytes.subarray(at, at + length);
  }
}

// The same as "%.17g" in C, which is what plutil uses.
function formatReal(value) {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value > 0 ? "+infinity" : "-infinity";
  if (value === 0) return "0.0";
  // Halfway between two numbers, C takes the even one and JavaScript the larger one.
  const [, start, last, rest, exponent] = /^-?(\d\.\d{15})(\d)(\d+)e(.+)$/.exec(value.toExponential(50));
  const isHalfway = /^50*$/.test(rest) && Number(last) % 2 === 0;
  const digits = isHalfway ? start + last : Math.abs(value).toExponential(16).split("e")[0];

  const power = Number(isHalfway ? exponent : value.toExponential(16).split("e")[1]);
  const plain = digits.replace(".", "");
  const sign = value < 0 ? "-" : "";
  const trim = (text) => text.replace(/\.?0*$/, "");
  if (power < -4 || power > 16) {
    return `${sign}${trim(digits)}e${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  }
  if (power < 0) return `${sign}0.${"0".repeat(-power - 1)}${trim(plain)}`;
  return sign + trim(`${plain.slice(0, power + 1)}.${plain.slice(power + 1)}`);
}

function formatDate(seconds) {
  const date = new Date(Math.floor(seconds + EPOCH) * 1000);
  if (Number.isNaN(date.getTime())) throw damaged();
  return date.toISOString().replace(".000Z", "Z");
}

const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const damaged = () => new Unreadable("the property list is damaged");
