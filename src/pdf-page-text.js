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

// The text of a page. Letters go in the order of the file, and where they are says if there is a space or a new line
// before them.
export class PageText {
  // The text after the last line from right to left, and where its last line starts.
  #text = "";
  #lineStart = 0;
  #endsInSpace = false;
  // Where the last letter ends, with its shape.
  #end;
  // The lines before #text, with several in the same text or one in pieces. See inReadingOrder.
  #done = [];
  #doneLength = 0;
  // The last line in pieces, if it has letters from right to left.
  #runs;
  // Where the last run starts, or the line if it only has one.
  #runStart;

  add(text, x, y, shape, width) {
    if (this.#doneLength + this.#text.length > LIMITS.outputLength) throw tooMuchText();
    const shown = SPECIAL.test(text) ? readable(text) : text;
    const before = this.#end && text ? this.#separator(shown, x, y, shape, width) : "";
    if (!this.#end || before === "\n") this.#runStart = { x, y };
    if (this.#runs || isRightToLeft(shown)) this.#addToRuns(shown, before, x, y);
    else {
      if (before === "\n") this.#lineStart = this.#text.length + 1;
      this.#text += before + shown;
    }
    // Looking for it in all the text of the page would take longer with each letter.
    if (before || shown) this.#endsInSpace = shown === "" || /\s$/.test(shown);
    // The marks on a letter do not take more place than the letter.
    if (this.#runs && this.#end && before !== "\n" && width === 0) return;
    this.#end = { x: x + shape.right * width, y: y + shape.up * width, shape };
  }

  lines() {
    return this.#all()
      .split("\n")
      .map((line) => line.trimEnd())
      .filter(Boolean);
  }

  count(letter) {
    return this.#all().split(letter).length - 1;
  }

  #all() {
    this.#endRuns();
    return [...inReadingOrder(this.#done), this.#text].join("\n");
  }

  #addToRuns(text, before, x, y) {
    if (before === "\n") {
      if (this.#runs) this.#endRuns();
      else this.#text += "\n";
      this.#lineStart = this.#text.length;
      if (!isRightToLeft(text)) {
        this.#text += text;
        return;
      }
    }
    if (!this.#runs) {
      // Most lines never need their pieces, so they are made now.
      this.#runs = [[...this.#text.slice(this.#lineStart)]];
      this.#done.push(this.#text.slice(0, this.#lineStart));
      this.#doneLength += this.#text.length;
      this.#text = "";
      this.#lineStart = 0;
    }
    if (before === GAP_BACK) this.#runs.push([" "]);
    else if (before === " ") this.#runs.at(-1).push(" ");
    if (before === GAP_BACK || before === BACK) {
      this.#runs.push([]);
      this.#runStart = { x, y };
    }
    if (text) this.#runs.at(-1).push(text);
    this.#doneLength += text.length + 1;
  }

  #endRuns() {
    if (this.#runs) this.#done.push(this.#runs);
    this.#runs = undefined;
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
    if (along < -half) return this.#goBack(text, x, y, shape, width);
    return along > half * SPACE && this.#needsSpace(text, width) ? " " : "";
  }

  // From right to left, the line goes on at the left, if nothing is there yet.
  #goBack(text, x, y, { direction, size, right, up }, width) {
    if (!this.#runs && !isRightToLeft(text)) return "\n";
    const [across, down] = direction;
    const free = across * (this.#runStart.x - x - right * width) + down * (this.#runStart.y - y - up * width);
    if (free < -size / 2) return "\n";
    return free > (size / 2) * SPACE && this.#needsSpace(text, width) ? GAP_BACK : BACK;
  }

  #needsSpace(text, width) {
    // Some files draw the mark of a letter before it, in the middle of its place.
    const isMark = this.#runs && width === 0;
    return !this.#endsInSpace && !isMark && !/^\s/.test(text);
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
