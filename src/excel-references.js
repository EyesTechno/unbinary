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
  const moveColumn = (mark, name) =>
    mark ? `$${name}` : columnName(wrap(columnNumber(name) + columns, MOST_COLUMNS));
  return formula.replace(PIECE, (whole, ...rest) => {
    const found = rest.at(-1);
    if (found.column1) return `${moveColumn(found.mark1, found.column1)}:${moveColumn(found.mark2, found.column2)}`;
    if (found.row1) return `${moveRow(found.mark3, found.row1)}:${moveRow(found.mark4, found.row2)}`;
    if (found.column) return moveColumn(found.mark5, found.column) + moveRow(found.mark6, found.row);
    return whole;
  });
}

// A reference that goes past one edge of the sheet comes back from the other.
const wrap = (number, size) => ((((number - 1) % size) + size) % size) + 1;
