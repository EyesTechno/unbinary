import { LIMITS, Unreadable } from "./limits.js";
import { Name, Ref, Text, Word } from "./pdf-values.js";

// The values of a PDF, one after the other: "/Name", "(text)", "<hex text>", "[list]", "<< /Key value >>" and numbers.

const byteOf = (letter) => letter.charCodeAt(0);
const LINE_FEED = 10;
const RETURN = 13;
const SLASH = byteOf("/");
const PERCENT = byteOf("%");
const BACKSLASH = byteOf("\\");
const OPEN_TEXT = byteOf("(");
const CLOSE_TEXT = byteOf(")");
const OPEN_LIST = byteOf("[");
const CLOSE_LIST = byteOf("]");
const LESS = byteOf("<");
const GREATER = byteOf(">");
const OPEN_BRACE = byteOf("{");
const CLOSE_BRACE = byteOf("}");
const ZERO = byteOf("0");
const SEVEN = byteOf("7");

const SPACE = new Set([0, 9, LINE_FEED, 12, RETURN, 32]);
const DELIMITER = new Set([...SPACE, ...Buffer.from("()<>[]{}/%")]);
const NUMBER = new Set(Buffer.from("0123456789+-."));
const ESCAPES = { n: LINE_FEED, r: RETURN, t: 9, b: 8, f: 12 };
const CONSTANTS = { true: true, false: false, null: null };

// Where a list or a dictionary ends.
export const END = Symbol("end");

export class Lexer {
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  // Goes to the next thing that is not a space or a comment.
  skipSpace() {
    const { bytes } = this;
    for (;;) {
      while (SPACE.has(bytes[this.at])) this.at++;
      if (bytes[this.at] !== PERCENT) return;
      while (this.at < bytes.length && bytes[this.at] !== LINE_FEED && bytes[this.at] !== RETURN) this.at++;
    }
  }

  // The next value or word, or undefined at the end.
  read(depth = 0) {
    if (depth > LIMITS.depth) throw new Unreadable("it is nested too deeply");
    this.skipSpace();
    if (this.at >= this.bytes.length) return undefined;
    const byte = this.bytes[this.at];
    if (!DELIMITER.has(byte)) return this.#word(byte);
    if (byte === SLASH) return this.#name();
    if (byte === OPEN_TEXT) return this.#text();
    const isDouble = this.bytes[this.at + 1] === byte;
    if (byte === LESS && !isDouble) return this.#hexText();
    this.at += isDouble && (byte === LESS || byte === GREATER) ? 2 : 1;
    if (byte === LESS) return this.#dictionary(depth);
    if (byte === OPEN_LIST) return this.#list(depth);
    if (byte === OPEN_BRACE || byte === CLOSE_BRACE || byte === CLOSE_TEXT) return new Word(String.fromCharCode(byte));
    // The only ones left are ">", ">>" and "]".
    return END;
  }

  // The letters up to the next space or sign.
  #letters() {
    const { bytes } = this;
    const start = this.at;
    while (this.at < bytes.length && !DELIMITER.has(bytes[this.at])) this.at++;
    return bytes.toString("latin1", start, this.at);
  }

  #word(first) {
    const word = this.#letters();
    if (NUMBER.has(first)) return toNumber(word);
    return Object.hasOwn(CONSTANTS, word) ? CONSTANTS[word] : new Word(word);
  }

  #name() {
    this.at++;
    const raw = this.#letters();
    if (!raw.includes("#")) return new Name(raw);
    return new Name(raw.replace(/#([\da-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))));
  }

  #text() {
    const { bytes } = this;
    const found = [];
    let depth = 1;
    this.at++;
    while (this.at < bytes.length) {
      const byte = bytes[this.at];
      this.at++;
      if (byte === OPEN_TEXT) depth++;
      if (byte === CLOSE_TEXT) depth--;
      if (depth === 0) break;
      if (byte === BACKSLASH) this.#escaped(found);
      else if (byte === RETURN) {
        this.#skipLineFeed();
        found.push(LINE_FEED);
      } else found.push(byte);
    }
    return new Text(Buffer.from(found));
  }

  // What is after a "\" in a text: a letter, up to three digits, or the end of a line, which is not of the text.
  #escaped(found) {
    const { bytes } = this;
    const next = bytes[this.at];
    this.at++;
    const letter = String.fromCharCode(next);
    if (isOctal(next)) {
      let value = next - ZERO;
      for (let count = 0; count < 2 && isOctal(bytes[this.at]); count++) {
        value = value * 8 + bytes[this.at] - ZERO;
        this.at++;
      }
      found.push(value & 255);
    } else if (Object.hasOwn(ESCAPES, letter)) found.push(ESCAPES[letter]);
    else if (next === RETURN) this.#skipLineFeed();
    else if (next !== LINE_FEED && next !== undefined) found.push(next);
  }

  // The end of a line can be of two bytes.
  #skipLineFeed() {
    if (this.bytes[this.at] === LINE_FEED) this.at++;
  }

  #hexText() {
    const end = this.bytes.indexOf(GREATER, this.at);
    const stop = end === -1 ? this.bytes.length : end;
    const digits = this.bytes.toString("latin1", this.at + 1, stop).replace(/[^\da-f]/gi, "");
    this.at = stop + 1;
    return new Text(Buffer.from(digits.length % 2 ? `${digits}0` : digits, "hex"));
  }

  #list(depth) {
    const items = [];
    let item = this.read(depth + 1);
    while (item !== END && item !== undefined) {
      pushValue(items, item);
      item = this.read(depth + 1);
    }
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

const isOctal = (byte) => byte >= ZERO && byte <= SEVEN;

// "5 0 R" is three values that make one.
function pushValue(items, item) {
  if (!(item instanceof Word)) items.push(item);
  else if (item.word === "R" && Number.isInteger(items.at(-1)) && Number.isInteger(items.at(-2))) {
    const [number, generation] = items.splice(-2);
    items.push(new Ref(number, generation));
  }
}

function toNumber(word) {
  const value = Number(word);
  if (!Number.isNaN(value)) return value;
  // Some programs write "--5" or "1.2.3" or "12-34".
  return Number.parseFloat(word.replace(/^-+/, "-").replace(/(?<=\d)-.*/, "")) || 0;
}
