import { LIMITS } from "./limits.js";
import { tooMuchText } from "./pdf-errors.js";
import { UNKNOWN } from "./pdf-fonts.js";
import { inReadingOrder, isRightToLeft } from "./right-to-left.js";

// A gap of this many halves of the size of the letters is a space. It is just over 0.3, which some programs write
// between letters: then the errors of the sums would decide, and they change with the place in the page.
const SPACE = 0.300001;
// Below this, one text is turned and the one before is not. It is 1 if they go in the same direction.
const SAME_DIRECTION = 0.95;
// Before a letter that is to the left of the others, with and without a space.
const GAP_BACK = Symbol("a space, and back");
const BACK = Symbol("back");
// Before a letter that goes under the accent that was drawn before it, and how far back it starts, in halves of the
// size.
const UNDER = Symbol("under");
const BELOW = -0.4;
// The accents that TeX draws on their own, with the mark that goes after a letter for each one.
const ACCENTS = {
  "`": "\u0300",
  "´": "\u0301",
  ˆ: "\u0302",
  "˜": "\u0303",
  "¯": "\u0304",
  "˘": "\u0306",
  "˙": "\u0307",
  "¨": "\u0308",
  "˚": "\u030a",
  "˝": "\u030b",
  ˇ: "\u030c",
  "¸": "\u0327",
};

// The text of a page. Letters go in the order of the file, and where they are says if there is a space or a new line
// before them.
export class PageText {
  #lines = [];
  // The line that is being read, which is the last one.
  #line;
  #length = 0;
  #endsInSpace = false;
  // Where the last letter ends, with its shape.
  #end;
  #lastLetter;

  add(text, x, y, shape, width) {
    if (this.#length > LIMITS.outputLength) throw tooMuchText();
    const shown = SPECIAL.test(text) ? readable(text) : text;
    const before = this.#end && text ? this.#separator(shown, x, y, shape, width) : "";
    const isNewLine = !this.#end || before === "\n";
    if (isNewLine) this.#startLine(x, y);
    this.#line.add(shown, isNewLine ? "" : before, x, y);
    this.#length += shown.length + 1;
    // Looking for it in all the text of the page would take longer with each letter.
    if (before || shown) this.#endsInSpace = shown === "" || /\s$/.test(shown);
    if (shown) this.#lastLetter = shown.at(-1);
    // The marks on a letter do not take more place than the letter.
    if (this.#line.runs && !isNewLine && width === 0) return;
    this.#end = { x: x + shape.right * width, y: y + shape.up * width, shape };
    if (shown.trim()) this.#line.measure(x, y, this.#end);
  }

  // The lines that are not empty, each one as { text, place }.
  lines() {
    const texts = inReadingOrder(this.#lines.map(({ text, runs }) => runs ?? text));
    return texts
      .map((text, index) => ({ text: text.trimEnd(), place: this.#lines[index].place }))
      .filter(({ text }) => text);
  }

  count(letter) {
    return this.#lines.reduce((count, line) => count + line.count(letter), 0);
  }

  #startLine(x, y) {
    this.#line = new Line(x, y);
    this.#lines.push(this.#line);
  }

  // What goes before a letter: a space, a new line, nothing, or that the line goes back for it.
  #separator(text, x, y, shape, width) {
    const { direction, size, isVertical } = shape;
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
    if (isTurned || away > half) return "\n";
    // TeX draws an accent and then goes back for its letter.
    const isBelow = along < half * BELOW && along > -size && !this.#line.runs && !isRightToLeft(text);
    if (isBelow && Object.hasOwn(ACCENTS, this.#lastLetter) && /^\p{L}/u.test(text)) return UNDER;
    if (along < -half) return this.#goBack(text, x, y, shape, width);
    return along > half * SPACE && this.#needsSpace(text, width) ? " " : "";
  }

  // From right to left, the line goes on at the left, if nothing is there yet.
  #goBack(text, x, y, { direction, size, right, up }, width) {
    if (!this.#line.runs && !isRightToLeft(text)) return "\n";
    const [across, down] = direction;
    const start = this.#line.runStart;
    const free = across * (start.x - x - right * width) + down * (start.y - y - up * width);
    if (free < -size / 2) return "\n";
    return free > (size / 2) * SPACE && this.#needsSpace(text, width) ? GAP_BACK : BACK;
  }

  #needsSpace(text, width) {
    // Some files draw the mark of a letter before it, in the middle of its place.
    const isMark = this.#line.runs && width === 0;
    return !this.#endsInSpace && !isMark && !/^\s/.test(text);
  }
}

class Line {
  text = "";
  // The text in pieces, if it has letters from right to left. See inReadingOrder.
  runs;
  // Where the last run starts, or the line if it only has one.
  runStart;
  // Where the letters are: { left, right, height, size, gap }. The first three are in the direction of the line, so a
  // page that is turned has the same ones. `gap` is the largest one between two letters.
  place;

  constructor(x, y) {
    this.runStart = { x, y };
  }

  // `before` is what the separator of a page gives, except a new line.
  add(text, before, x, y) {
    if (before === UNDER) {
      this.text = this.text.slice(0, -1) + withAccent(text, ACCENTS[this.text.at(-1)]);
      return;
    }
    if (!this.runs && !isRightToLeft(text)) {
      this.text += before + text;
      return;
    }
    // Most lines never need their pieces, so they are made now.
    this.runs ??= [[...this.text]];
    if (before === GAP_BACK) this.runs.push([" "]);
    else if (before === " ") this.runs.at(-1).push(" ");
    if (before === GAP_BACK || before === BACK) {
      this.runs.push([]);
      this.runStart = { x, y };
    }
    if (text) this.runs.at(-1).push(text);
  }

  // A letter that starts in x and y and ends in `end`.
  measure(x, y, { x: endX, y: endY, shape }) {
    const [across, down] = shape.direction;
    const left = across * x + down * y;
    const right = across * endX + down * endY;
    const height = across * y - down * x;
    this.place ??= { left, right: left, height, size: 0, gap: 0, isVertical: shape.isVertical };
    const { place } = this;
    place.gap = Math.max(place.gap, left - place.right);
    place.right = Math.max(place.right, right);
    // Small letters above or below the others are not at the height of the line.
    if (shape.size > place.size) Object.assign(place, { size: shape.size, height });
  }

  count(letter) {
    const text = this.runs ? this.runs.flat().join("") : this.text;
    return text.split(letter).length - 1;
  }
}

// The letters i and j have no dot under an accent, and Unicode only puts together the ones that do.
const WITH_DOT = { ı: "i", ȷ: "j" };
function withAccent(text, accent) {
  const [first] = text;
  return ((WITH_DOT[first] ?? first) + accent).normalize("NFC") + text.slice(first.length);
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
