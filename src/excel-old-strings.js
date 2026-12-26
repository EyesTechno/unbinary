import { ByteReader } from "./byte-reader.js";
import { damaged, lettersOf } from "./excel-old-records.js";

const HAS_READING_AIDS = 4;
const HAS_FORMATS = 8;

// All the texts of the cells, from the record that has them and the ones where it goes on.
export function readStrings(parts) {
  return new StringsReader(parts).read();
}

class StringsReader {
  #parts;
  #index = 0;
  #part;

  constructor(parts) {
    this.#parts = parts;
    this.#part = new ByteReader(parts[0], 4);
  }

  read() {
    const strings = [];
    for (let left = this.#part.uint32(); left > 0; left--) {
      if (this.#isAtEnd) {
        // Some programs say that there are more texts than there are.
        if (this.#index + 1 >= this.#parts.length) break;
        this.#next();
      }
      strings.push(this.#readString());
    }
    return strings;
  }

  get #isAtEnd() {
    return this.#left <= 0;
  }

  get #left() {
    return this.#part.bytes.length - this.#part.at;
  }

  #next() {
    this.#index++;
    if (this.#index >= this.#parts.length) throw damaged();
    this.#part = new ByteReader(this.#parts[this.#index]);
  }

  #readString() {
    const count = this.#part.uint16();
    const flags = this.#part.uint8();
    let after = 0;
    if (flags & HAS_FORMATS) after += 4 * this.#part.uint16();
    if (flags & HAS_READING_AIDS) after += this.#part.uint32();
    const text = this.#readLetters(count, flags);
    this.#skip(after);
    return text;
  }

  // A text can go on in the next record, and then its first byte says again if letters have one byte or two.
  #readLetters(count, flags) {
    let { width, encoding } = lettersOf(flags);
    let text = "";
    let left = count;
    while (left > 0) {
      if (this.#isAtEnd) {
        this.#next();
        ({ width, encoding } = lettersOf(this.#part.uint8()));
      }
      const step = Math.min(left, Math.floor(this.#left / width));
      if (step === 0) throw damaged();
      const { bytes, at } = this.#part;
      text += bytes.toString(encoding, at, at + step * width);
      this.#part.at += step * width;
      left -= step;
    }
    return text;
  }

  #skip(count) {
    let left = count;
    while (left > 0) {
      if (this.#isAtEnd) this.#next();
      const step = Math.min(left, this.#left);
      this.#part.at += step;
      left -= step;
    }
  }
}
