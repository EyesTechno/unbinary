import { LIMITS } from "./limits.js";
import { tooMuchText } from "./pdf-errors.js";
import { UNKNOWN } from "./pdf-fonts.js";

// A gap of this many halves of the size of the letters is a space. It is just over 0.3, which some programs write
// between letters: then the errors of the sums would decide, and they change with the place in the page.
const SPACE = 0.300001;
// Below this, one text is turned and the one before is not. It is 1 if they go in the same direction.
const SAME_DIRECTION = 0.95;

// The text of a page. Letters go in the order of the file, and where they are says if there is a space or a new line
// before them.
export class PageText {
  #text = "";
  #endsInSpace = false;
  // Where the last letter ends, with its shape.
  #end;

  add(text, x, y, shape, width) {
    if (this.#text.length > LIMITS.outputLength) throw tooMuchText();
    const before = this.#end && text ? this.#separator(text, x, y, shape) : "";
    const added = before + (SPECIAL.test(text) ? readable(text) : text);
    this.#text += added;
    // Looking for it in all the text of the page would take longer with each letter.
    if (added) this.#endsInSpace = /\s$/.test(added);
    this.#end = { x: x + shape.right * width, y: y + shape.up * width, shape };
  }

  lines() {
    return this.#text
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean);
  }

  count(letter) {
    return this.#text.split(letter).length - 1;
  }

  #separator(text, x, y, { direction, size, isVertical }) {
    const last = this.#end;
    const right = x - last.x;
    const up = y - last.y;
    const [across, down] = last.shape.direction;
    const half = Math.min(last.shape.size, size) / 2;
    if (isVertical) return Math.abs(right) > half ? "\n" : "";

    // How far this letter is from the last one, in the direction of the line and away from it.
    const along = across * right + down * up;
    const away = Math.abs(across * up - down * right);
    const isTurned = direction[0] * across + direction[1] * down < SAME_DIRECTION;
    if (isTurned || away > half || along < -half) return "\n";
    return along > half * SPACE && !this.#endsInSpace && !/^\s/.test(text) ? " " : "";
  }
}

const SPECIAL = /[\0-\x1f\x7f-\x9f\ufb00-\ufb06\ufffe\uffff]/;
// Codes that are not letters are what some programs write for the ones that they do not know.
const readable = (text) =>
  text
    .replaceAll("\0", "")
    .replace(/[\t\n\r]/g, " ")
    .replace(/[\x01-\x1f\x7f-\x9f\ufffe\uffff]/g, UNKNOWN)
    // Some fonts have one shape for "fi", but it is two letters.
    .replace(/[\ufb00-\ufb06]/g, (letters) => letters.normalize("NFKC"));
