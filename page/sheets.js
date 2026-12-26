// What the page knows about spreadsheets: the number of each row, and that a formula did not change if its references
// only moved together with the rows. Without this, one new row looks like a change in every formula below it.
export const SHEETS = new Set(["excel", "excel-old", "opendocument-sheet"]);

const NAMES = "== Names";
const ROW = /^[A-Z]{1,3}: /;
const COLUMN = /(^| \| )([A-Z]{1,3}: )/;
// A formula goes until its result, which can have any text.
const FORMULA = /^\{?=(?:"(?:[^"]|"")*"|(?! -> )[^"])*/;
// A text in quotes, or the sheet and then a cell, a range or whole rows, such as 3:5. The sheet is as in Excel or as in
// OpenDocument.
const CELL = String.raw`\$?[A-Z]{1,3}\$?\d+`;
const REFERENCE = new RegExp(
  String.raw`"(?:[^"]|"")*"|(?<![\p{L}\p{N}_.$'])(?:\$?('(?:[^']|'')*'|[\p{L}\p{N}_.]+)!|\$?('(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_]*)\.)?(${CELL}(?::${CELL})?|\$?\d+:\$?\d+)(?![\p{L}\p{N}_.(!])`,
  "giu",
);

// The sheet and the number of each line that is a row. The other lines have the number 0.
export function readSheets(lines) {
  const [sheets, numbers] = [[], new Int32Array(lines.length)];
  let [sheet, row, isInRows] = [undefined, 0, false];
  for (const [index, line] of lines.entries()) {
    if (line.startsWith("== ")) {
      sheet = line === NAMES ? NAMES : /^== Sheet: (.*?)(?: \((?:(?:chart|dialog|macros|hidden|veryHidden)(?:, )?)+\))?$/s.exec(line)?.[1];
      [row, isInRows] = [0, sheet !== undefined && sheet !== NAMES];
    } else if (isInRows) {
      const [, empty, place] = /^\((?:(\d+) empty rows?|row (\d+))\)$/.exec(line) ?? [];
      if (empty) row += Number(empty);
      else if (place) row = Number(place) - 1;
      else if (ROW.test(line)) numbers[index] = ++row;
      else isInRows = false;
    }
    sheets.push(sheet);
  }
  return { sheets, numbers };
}

// The text to find the partner of each line. In a row, the references without a $ say how far they are, because then a
// formula is the same in every row where somebody copied it.
export function sheetKeys(lines, { numbers }) {
  return lines.map((line, index) => {
    if (numbers[index] === 0) return line;
    return changeReferences(line, true, (sheet, place) => place.replace(/(?<![$\d])\d+/g, (row) => `[${row - numbers[index]}]`));
  });
}

// Where the rows of the old file are in the new one, from pairs of [index, new index] in order.
export class Moves {
  #before;
  #sheets = new Map();

  constructor(before, after, pairs) {
    this.#before = before;
    for (const [index, other] of pairs) {
      if (before.numbers[index] === 0 || after.numbers[other] === 0) continue;
      const [sheet, name] = [before.sheets[index], after.sheets[other]];
      if (!this.#sheets.has(sheet)) this.#sheets.set(sheet, { name, from: [], to: [], all: new Set() });
      const rows = this.#sheets.get(sheet);
      if (rows.name !== name) continue;
      rows.from.push(before.numbers[index]);
      rows.to.push(after.numbers[other]);
    }
    for (const [index, row] of before.numbers.entries()) if (row > 0) this.#sheets.get(before.sheets[index])?.all.add(row);
  }

  // An old line with its references as they have to be in the new file. If nothing else changed, this is the new line.
  follow(line, index) {
    const own = this.#before.sheets[index];
    if (own === undefined) return line;
    // A format, a filter and the like lose the cells of a row that is gone.
    if (this.#before.numbers[index] === 0 && own !== NAMES) line = line.replace(/^(\[\w+)((?: \$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)+)/, (_, name, places) => name + places.replace(/ [^ ]+/g, (place) => this.#withoutGone(own, place)));
    return changeReferences(line, this.#before.numbers[index] > 0, (sheet, place) => {
      const name = sheet?.replace(/^'(.*)'$/s, "$1").replaceAll("''", "'") ?? own;
      return place.replace(/\d+/g, (row) => this.#follow(name, Number(row)));
    }, own === NAMES);
  }

  // A place without the rows at its start and its end that are gone, or nothing if all are.
  #withoutGone(sheet, place) {
    const [first, last = first] = place.match(/\d+/g).map(Number);
    let [from, to] = [first, last];
    while (from <= to && this.#isGone(sheet, from)) from++;
    while (to > from && this.#isGone(sheet, to)) to--;
    if (from > to) return "";
    let isStart = true;
    return place.replace(/\d+/g, () => {
      const row = isStart ? from : to;
      isStart = false;
      return row;
    });
  }

  // If a row had something, has no partner, and the ones below came up to its place.
  #isGone(sheet, row) {
    const { all, from, to } = this.#sheets.get(sheet) ?? {};
    if (!all?.has(row)) return false;
    const next = countUntil(from, row);
    if (next > 0 && from[next - 1] === row) return false;
    return next > 0 && next < from.length && to[next] - from[next] < to[next - 1] - from[next - 1];
  }

  #follow(sheet, row) {
    const { from, to } = this.#sheets.get(sheet) ?? { from: [] };
    if (from.length === 0) return row;
    const low = countUntil(from, row);
    const shiftOf = (at) => to[at] - from[at];
    if (low > 0 && from[low - 1] === row) return to[low - 1];
    // It is empty or gone. It only moved for sure if the rows around it moved together.
    if (low === 0) return Math.max(1, row + shiftOf(0));
    return low === from.length || shiftOf(low) === shiftOf(low - 1) ? row + shiftOf(low - 1) : row;
  }
}

// How many of these rows, which are in order, are not below this one.
function countUntil(rows, row) {
  let [low, high] = [0, rows.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle] <= row) low = middle + 1;
    else high = middle;
  }
  return low;
}

// Changes the places in the formulas of a row, and in the other lines the ones that say where something is, such as in
// [format A1:B2] bold.
function changeReferences(line, isRow, change, isName) {
  const inText = (text) => text.replace(REFERENCE, (whole, sheet, other, place) => (place ? whole.slice(0, whole.length - place.length) + change(sheet ?? other, place) : whole));
  if (!isRow) return isName ? line.replace(/(?<=: ).*/s, inText) : line.replace(/^\[(?:merged|hidden)\] .*|^\[\w+ [^\]]*/s, inText);
  if (!line.includes("=")) return line;
  // One in three parts is what is in a cell.
  return line
    .split(COLUMN)
    .map((part, index) => (index % 3 === 0 ? part.replace(FORMULA, inText) : part))
    .join("");
}

// The text of a row without the letters of its columns and its formulas, which say nothing about how alike two rows are.
export const valuesOf = (line) =>
  line
    .split(COLUMN)
    .filter((_, index) => index % 3 === 0)
    .map((cell) => cell.replace(FORMULA, "="))
    .join(" | ");

// The cells of a row, each one as [the letters of its column, what is in it].
export function cellsOf(line) {
  const parts = line.split(COLUMN);
  return parts.slice(1).flatMap((_, index) => (index % 3 === 0 ? [[parts[index + 1] + parts[index + 2], parts[index + 3]]] : []));
}
