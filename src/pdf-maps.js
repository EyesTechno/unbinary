import { lettersOfName } from "./pdf-letters.js";
import { Lexer } from "./pdf-lexer.js";
import { Name, Text, Word } from "./pdf-values.js";

// The lists that say what each code of a font means, in the language of PostScript:
//
//   2 beginbfchar <01> <0041> <02> <00660069> endbfchar
//   1 beginbfrange <10> <1F> <0061> endbfrange

// The number that some bytes make, with the first one first.
export const numberOf = (bytes) => bytes.reduce((sum, byte) => sum * 256 + byte, 0);

export function readMap(pdf, stream) {
  const map = new CodeMap();
  const lexer = new Lexer(pdf.unpackIfGood(stream));
  let items = [];
  for (let item = lexer.read(); item !== undefined; item = lexer.read()) {
    if (item instanceof Word) {
      map.add(item.word, items);
      items = [];
    } else items.push(item);
  }
  return map;
}

class CodeMap {
  isVertical = false;
  #letters = new Map();
  #letterRanges = [];
  #glyphRanges = [];
  // The first and the last code of each kind of codes, as bytes.
  #sizes = [];

  // What the word that ends a list does with the values before it.
  static #actions = {
    endbfchar: (map, items) => {
      for (const [code, letters] of groupsOf(items, 2)) map.#letters.set(numberOf(code.bytes), textOf(letters));
    },
    endbfrange: (map, items) => {
      for (const range of rangesOf(items)) map.#letterRanges.push(range);
    },
    endcidchar: (map, items) => {
      for (const [{ bytes }, first] of groupsOf(items, 2)) {
        map.#glyphRanges.push({ from: numberOf(bytes), to: numberOf(bytes), first });
      }
    },
    endcidrange: (map, items) => {
      for (const range of rangesOf(items)) map.#glyphRanges.push(range);
    },
    endcodespacerange: (map, items) => {
      for (const [low, high] of groupsOf(items, 2)) {
        if (high instanceof Text) map.#sizes.push([low.bytes, high.bytes]);
      }
    },
    def: (map, items) => {
      if (items.at(-2)?.name === "WMode") map.isVertical = items.at(-1) === 1;
    },
  };

  add(word, items) {
    if (Object.hasOwn(CodeMap.#actions, word)) CodeMap.#actions[word](this, items);
  }

  // The letters of a code, or undefined.
  get(code) {
    if (!this.#letters.has(code)) this.#letters.set(code, this.#lettersInRange(code));
    return this.#letters.get(code) || undefined;
  }

  #lettersInRange(code) {
    const range = rangeWith(this.#letterRanges, code);
    if (!range) return undefined;
    const { from, first } = range;
    return Array.isArray(first) ? textOf(first[code - from]) : nextLetters(textOf(first), code - from);
  }

  // How many bytes the code that starts here has.
  sizeAt(bytes, at) {
    const isIn = ([low, high]) =>
      low.every((byte, index) => bytes[at + index] >= byte && bytes[at + index] <= high[index]);
    return (this.#sizes.find(isIn) ?? this.#sizes[0])?.[0].length || 2;
  }

  glyphOf(code) {
    const range = rangeWith(this.#glyphRanges, code);
    return range ? range.first + code - range.from : code;
  }
}

// The values in groups of this size that start with a code.
function* groupsOf(items, size) {
  for (let at = 0; at + size <= items.length; at += size) {
    if (items[at] instanceof Text) yield items.slice(at, at + size);
  }
}

// From one code to another, with what the first one means.
function* rangesOf(items) {
  for (const [from, to, first] of groupsOf(items, 3)) {
    if (to instanceof Text) yield { from: numberOf(from.bytes), to: numberOf(to.bytes), first };
  }
}

// Some lists have ranges that are too long, and then the right ones.
const rangeWith = (ranges, code) => ranges.findLast(({ from, to }) => code >= from && code <= to);

function textOf(value) {
  if (value instanceof Text) return lettersOfBytes(value.bytes);
  return value instanceof Name ? lettersOfName(value.name) : undefined;
}

// Letters of two bytes with the first one first. Some programs write only one byte.
function lettersOfBytes(bytes) {
  if (bytes.length === 1) return String.fromCharCode(bytes[0]);
  return Buffer.from(bytes.subarray(0, bytes.length & ~1))
    .swap16()
    .toString("utf16le");
}

// In a range, only the last letter changes.
function nextLetters(text, count) {
  if (!text) return undefined;
  const last = text.charCodeAt(text.length - 1) + count;
  return text.slice(0, -1) + String.fromCharCode(last & 0xffff);
}
