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
      if (!this.#sheets.has(sheet)) this.#sheets.set(sheet, { name, from: [], to: [] });
      const rows = this.#sheets.get(sheet);
      if (rows.name !== name) continue;
      rows.from.push(before.numbers[index]);
      rows.to.push(after.numbers[other]);
    }
  }

  // An old line with its references as they have to be in the new file. If nothing else changed, this is the new line.
  follow(line, index) {
    const own = this.#before.sheets[index];
    if (own === undefined) return line;
    return changeReferences(line, this.#before.numbers[index] > 0, (sheet, place) => {
      const name = sheet?.replace(/^'(.*)'$/s, "$1").replaceAll("''", "'") ?? own;
      return place.replace(/\d+/g, (row) => this.#follow(name, Number(row)));
    }, own === NAMES);
  }

  #follow(sheet, row) {
    const { from, to } = this.#sheets.get(sheet) ?? { from: [] };
    if (from.length === 0) return row;
    // How many of the known rows are not below this one.
    let [low, high] = [0, from.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (from[middle] <= row) low = middle + 1;
      else high = middle;
    }
    const shiftOf = (at) => to[at] - from[at];
    if (low > 0 && from[low - 1] === row) return to[low - 1];
    // It is empty or gone. It only moved for sure if the rows around it moved together.
    if (low === 0) return Math.max(1, row + shiftOf(0));
    return low === from.length || shiftOf(low) === shiftOf(low - 1) ? row + shiftOf(low - 1) : row;
  }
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
