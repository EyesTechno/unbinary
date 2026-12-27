import { columnName, columnNumber } from "./sheet.js";

const MOST_ROWS = 1_048_576;
const MOST_COLUMNS = 16_384;

// What looks like a reference in these is something else: a text, the name of a sheet, or a file or a column of a
// table.
const NOT_REFERENCES = [/"(?:[^"]|"")*"/, /'(?:[^']|'')*'/, /\[[^\]]*\]/];
const REFERENCES = [
  // "A:$C"
  /(?<mark1>\$?)(?<column1>[A-Z]{1,3}):(?<mark2>\$?)(?<column2>[A-Z]{1,3})/,
  // "$3:5"
  /(?<mark3>\$?)(?<row1>\d+):(?<mark4>\$?)(?<row2>\d+)/,
  // "$B$12"
  /(?<mark5>\$?)(?<column>[A-Z]{1,3})(?<mark6>\$?)(?<row>\d+)/,
];
// Inside a longer name, such as "TAX2025", they are not references either.
const alone = ({ source }) => `(?<![\\w.$])${source}(?![\\w.(!])`;
const PIECE = new RegExp([...NOT_REFERENCES.map(({ source }) => source), ...REFERENCES.map(alone)].join("|"), "gi");

// The formula as it is some rows and columns away. The references with "$" do not move.
export function moveFormula(formula, rows, columns) {
  if (rows === 0 && columns === 0) return formula;
  const moveRow = (mark, row) => (mark ? `$${row}` : wrap(Number(row) + rows, MOST_ROWS));
  const moveColumn = (mark, name) => (mark ? `$${name}` : columnName(wrap(columnNumber(name) + columns, MOST_COLUMNS)));
  return formula.replace(PIECE, (whole, ...rest) => {
    const found = rest.at(-1);
    if (found.column1) return `${moveColumn(found.mark1, found.column1)}:${moveColumn(found.mark2, found.column2)}`;
    if (found.row1) return `${moveRow(found.mark3, found.row1)}:${moveRow(found.mark4, found.row2)}`;
    if (found.column) return moveColumn(found.mark5, found.column) + moveRow(found.mark6, found.row);
    return whole;
  });
}

const CELL = String.raw`\$?[A-Z]{1,3}\$?\d+`;
const NEAR = new RegExp(
  [
    // Google Sheets saves its own functions as a formula inside a text.
    String.raw`(?<start>\bDUMMYFUNCTION\(")(?<inside>(?:[^"]|"")*)"`,
    ...NOT_REFERENCES.map(({ source }) => source),
    // Another sheet, as in Excel and as in OpenDocument. Its rows do not move with the ones of this one.
    String.raw`[!.]${CELL}(?::\.?${CELL})?`,
    String.raw`(?<![\p{L}\p{N}_.$])(?<column>\$?[A-Z]{1,3})(?<row>\d+)(?![\p{L}\p{N}_.(!])`,
  ].join("|"),
  "giu",
);
// The farthest row that is said from the one of the formula, such as the same month of the year before.
const NEAREST = 12;

// The formula of a cell with the rows next to it said from its own one: "=B7*C7" in the row 7 is "=B[row]*C[row]", and
// B6 there is B[row-1]. A new row above moves the cell and what it uses together, so the formula stays the same. A cell
// that is far keeps its number, and so does one near the start of the sheet: a new row is more likely to go between the
// two than above both.
export function sayNearRows(formula, row) {
  return formula.replace(NEAR, (whole, ...rest) => {
    const { start, inside, column, row: other } = rest.at(-1);
    if (start) return `${start}${sayNearRows(inside.replaceAll('""', '"'), row).replaceAll('"', '""')}"`;
    if (!column) return whole;
    const away = Number(other) - row;
    if (away === 0) return `${column}[row]`;
    if (Math.abs(away) > NEAREST || Math.abs(away) >= Math.min(other, row)) return whole;
    return `${column}[row${away > 0 ? "+" : ""}${away}]`;
  });
}

// A reference that goes past one edge of the sheet comes back from the other.
const wrap = (number, size) => ((((number - 1) % size) + size) % size) + 1;
