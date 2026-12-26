import { archiveLines, isArchive } from "../src/archive.js";
import { LIMITS, Unreadable } from "../src/limits.js";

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
    if (type === "array") {
      for (const item of value) yield* write(readObject, item, depth + 1);
    } else {
      for (const [name, item] of value) {
        yield* `${tabs}\t<key>${escape(name)}</key>`.split("\n");
        yield* write(readObject, item, depth + 1);
      }
    }
    yield `${tabs}</${type}>`;
  } else if (type === "data") {
    yield `${tabs}<data>`;
    // As wide as plutil does it: 76 columns, with 8 for each tab.
    const width = Math.max(4, Math.floor((76 - depth * 8) / 4) * 4);
    for (let at = 0; at < value.length; at += (width / 4) * 3) {
      yield tabs + value.toString("base64", at, at + (width / 4) * 3);
    }
    yield `${tabs}</data>`;
  } else if (type === "bool") {
    yield `${tabs}<${value}/>`;
  } else if (type === "uid") {
    yield `${tabs}<dict>`;
    yield `${tabs}\t<key>CF$UID</key>`;
    yield `${tabs}\t<integer>${value}</integer>`;
    yield `${tabs}</dict>`;
  } else {
    yield* `${tabs}<${type}>${escape(value)}</${type}>`.split("\n");
  }
}

function openPlist(bytes) {
  const trailer = bytes.length - TRAILER;
  const offsetSize = bytes[trailer + 6];
  const referenceSize = bytes[trailer + 7];
  const count = Number(bytes.readBigUInt64BE(trailer + 8));
  const top = Number(bytes.readBigUInt64BE(trailer + 16));
  const table = Number(bytes.readBigUInt64BE(trailer + 24));
  if (table + count * offsetSize > trailer) throw damaged();

  const slice = (at, length) => {
    if (at < 8 || at + length > trailer) throw damaged();
    return bytes.subarray(at, at + length);
  };
  const integer = (at, size) => BigInt(`0x${slice(at, size).toString("hex") || "0"}`);

  function readObject(index, isName = false) {
    if (index >= count) throw damaged();
    let at = Number(integer(table + index * offsetSize, offsetSize));
    const kind = slice(at, 1)[0] >> 4;
    // Names are always text. Without this, a dictionary could be its own name, forever.
    if (isName && kind !== 0x5 && kind !== 0x6) throw damaged();
    let size = bytes[at] & 0xf;
    at++;

    if (kind === 0x0 && (size === 8 || size === 9)) return { type: "bool", value: size === 9 };
    if (kind === 0x1 && size <= 4) {
      const length = 2 ** size;
      const value = integer(at, length);
      // Only the ones of 8 and 16 bytes have a sign.
      return { type: "integer", value: String(length < 8 ? value : BigInt.asIntN(length * 8, value)) };
    }
    if (kind === 0x2 && (size === 2 || size === 3)) {
      const number = size === 2 ? slice(at, 4).readFloatBE() : slice(at, 8).readDoubleBE();
      return { type: "real", value: formatReal(number), real: number };
    }
    if (kind === 0x3 && size === 3) return { type: "date", value: formatDate(slice(at, 8).readDoubleBE()) };
    if (kind === 0x8) return { type: "uid", value: String(integer(at, size + 1)) };

    if (size === 0xf) {
      const length = 2 ** (slice(at, 1)[0] & 0xf);
      size = Number(integer(at + 1, length));
      at += 1 + length;
    }
    if (kind === 0x4) return { type: "data", value: slice(at, size) };
    if (kind === 0x5) return { type: "string", value: slice(at, size).toString("latin1") };
    if (kind === 0x6) return { type: "string", value: UTF_16.decode(slice(at, size * 2)) };

    const isDict = kind === 0xd;
    if (!isDict && kind !== 0xa) throw damaged();
    slice(at, size * referenceSize * (isDict ? 2 : 1));
    const references = (from) =>
      Array.from({ length: size }, (_, item) => Number(integer(from + item * referenceSize, referenceSize)));
    if (!isDict) return { type: "array", value: references(at) };
    const values = references(at + size * referenceSize);
    const pairs = references(at).map((name, item) => [readObject(name, true).value, values[item]]);
    // The order in the file changes from one save to the next.
    return { type: "dict", value: pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) };
  }

  return { readObject, top };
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
