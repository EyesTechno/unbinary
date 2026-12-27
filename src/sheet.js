// What the formats of spreadsheets have in common.
import { say } from "./phrase.js";

export function columnName(number) {
  let name = "";
  for (let left = number; left > 0; left = Math.floor((left - 1) / 26)) {
    name = String.fromCharCode(65 + ((left - 1) % 26)) + name;
  }
  return name;
}

export function columnNumber(name) {
  let number = 0;
  for (const letter of name.toUpperCase()) number = number * 26 + letter.charCodeAt(0) - 64;
  return number;
}

// The most digits of a decimal, as in Excel, which stores 0.1 + 0.2 as 0.30000000000000004 and shows 0.3.
const MOST_DIGITS = 15;

export const emptyRows = (count) => (count === 1 ? say`(${count} empty row)` : say`(${count} empty rows)`);

// Text that could be taken for something else goes in quotes.
export function quoteText(text) {
  if (text === "") return "";
  const isPlain = /^[^\s="#{][^]*$/.test(text) && !/\s$/.test(text) && Number.isNaN(Number(text));
  return isPlain && !/^(TRUE|FALSE|-?\d+[-:]\d.*)$/.test(text) ? text : `"${text}"`;
}

export function showNumber(text) {
  const number = Number(text);
  if (text.trim() === "" || !Number.isFinite(number)) return text;
  // An account or a reference of 20 digits, which JavaScript would round.
  if (!Number.isSafeInteger(number) && /^-?\d+$/.test(text)) return String(BigInt(text));
  // With no more digits than that, there is nothing to round.
  const isExact = text.length <= MOST_DIGITS || Number.isInteger(number);
  return String(isExact ? number : Number(number.toPrecision(MOST_DIGITS)));
}

// Excel starts each note with the name of its author in a line of its own, which is said already.
export const withoutAuthor = (text, author) =>
  author && text.startsWith(`${author}:\n`) ? text.slice(author.length + 2) : text;

const MOST_RANGES = 50;

// Joins cells with the same text into ranges. Cells have to come row by row.
export class Ranges {
  #groups = new Map();
  // The ones that end in the row before, and the ones that end in this one.
  #above = new Map();
  #current = new Map();
  #row = 0;
  #last;
  // What each column with cells says as a whole, and the columns that have some cell that says something else.
  #textOfColumns = new Map();
  #mixedColumns = new Set();

  add(text, row, column) {
    if (text !== this.#textOfColumn(column)) this.#mixedColumns.add(column);
    if (row !== this.#row) {
      this.#endRow();
      if (row !== this.#row + 1) this.#above.clear();
      this.#row = row;
    }
    if (this.#last?.text === text && this.#last.right === column - 1) this.#last.right = column;
    else {
      this.#endRange();
      this.#last = { text, left: column, right: column };
    }
  }

  // Whole columns or rows, such as { type: "row", from: 3, to: 3 }.
  addWhole(text, type, from, to = from) {
    if (!text) return;
    const last = this.#group(text).findLast((range) => range.type === type);
    if (last?.to === from - 1) last.to = to;
    else this.#group(text).push({ type, from, to });
  }

  // The texts can be phrases, and the ones that say the same have to be the same object.
  // The ranges of each text, and the text, in alphabetical order. The columns go first, then the rows and then the
  // cells.
  *all() {
    this.#endRow();
    const order = [...this.#groups].sort(([a], [b]) => (String(a) < String(b) ? -1 : 1));
    for (const [text, group] of order) {
      const whole = group.filter((range) => range.type);
      const cells = group.filter((range) => !range.type);
      // All or none, because the ones that are left say which cells do not have it.
      const ranges = cells.every((range) => this.#isInColumns(text, range)) ? whole : group;
      const sorted = ["column", "row", undefined].flatMap((type) => ranges.filter((range) => range.type === type));
      const shown = sorted.slice(0, MOST_RANGES).map(showRange).join(" ");
      const more = ranges.length - MOST_RANGES;
      yield [more > 0 ? say`${shown} and ${more} more` : shown, text];
    }
  }

  #textOfColumn(column) {
    if (!this.#textOfColumns.has(column)) {
      const isHere = ({ type, from, to }) => type === "column" && column >= from && column <= to;
      const [text] = [...this.#groups].find(([, ranges]) => ranges.some(isHere)) ?? [""];
      this.#textOfColumns.set(column, text);
    }
    return this.#textOfColumns.get(column);
  }

  // If the columns of some cells say the same, and no other cell of them says something else. Then the cells are not
  // needed, and they would change with each new row.
  #isInColumns(text, { left, right }) {
    for (let column = left; column <= right; column++) {
      if (this.#textOfColumn(column) !== text || this.#mixedColumns.has(column)) return false;
    }
    return true;
  }

  #group(text) {
    if (!this.#groups.has(text)) this.#groups.set(text, []);
    return this.#groups.get(text);
  }

  #endRow() {
    this.#endRange();
    this.#above = this.#current;
    this.#current = new Map();
  }

  #endRange() {
    if (!this.#last) return;
    const { text, left, right } = this.#last;
    this.#last = undefined;
    if (!text) return;
    const key = `${left}:${right}:${text}`;
    let range = this.#above.get(key);
    if (range) range.bottom = this.#row;
    else {
      range = { left, right, top: this.#row, bottom: this.#row };
      this.#group(text).push(range);
    }
    this.#current.set(key, range);
  }
}

function showRange({ type, from, to, left, right, top, bottom }) {
  if (type === "column") return `${columnName(from)}:${columnName(to)}`;
  if (type === "row") return `${from}:${to}`;
  const first = `${columnName(left)}${top}`;
  const last = `${columnName(right)}${bottom}`;
  return first === last ? first : `${first}:${last}`;
}

// By row and then by column. Excel does not keep any order.
export function sortRanges(ranges) {
  const position = (range) => {
    const [, column, row] = /^([A-Z]*)(\d*)/i.exec(range);
    return [Number(row), columnNumber(column)];
  };
  const found = ranges.map((range) => [range, ...position(range)]);
  return found.sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([range]) => range);
}
