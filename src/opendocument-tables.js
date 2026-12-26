import { addMerged } from "./merged-cells.js";
import { textOf } from "./office.js";

// A repeated row or cell says how many times. More than this are shown once, with the number.
const MOST_REPEATED = 1000;
const TABLE_GROUP = /^table:table-(header-)?(rows|columns|row-group|column-group)$/;

// The rows of a table as { cells, times, note }, and each cell as { element, note, merged }, where `merged` is a text
// such as "[2 columns]" if it is joined with others.
export function readTable(table) {
  const rows = [];
  // The cells of the rows above that also take this one, by the column where they start.
  let above = new Map();
  for (const row of tableItems(table, "table:table-row")) {
    const { count, ...repetition } = repeated(row, "rows");
    const cells = readCells(row, above);
    rows.push({ cells, ...repetition });
    above = cellsBelow([...above.values(), ...cells], count);
  }
  const merged = addMerged(rows.map(({ cells }) => cells));
  return rows.map((row, index) => ({ ...row, cells: merged[index] }));
}

function readCells(row, above) {
  const cells = [];
  let column = 0;
  for (const element of tableItems(row, "table:table-cell", "table:covered-table-cell")) {
    const isCovered = element.name === "table:covered-table-cell";
    const { count, times, note } = repeated(element, "columns");
    for (let start = column; start < column + times; start++) {
      const isUnderLast = isCovered && start < (cells.at(-1)?.end ?? 0);
      // Programs leave it empty, but the format lets it have text.
      if (isUnderLast && !textOf(element)) continue;
      const cellAbove = isCovered ? above.get(start) : undefined;
      const end = cellAbove?.end ?? start + spanned(element, "columns");
      cells.push({ element, note, start, end, rows: spanned(element, "rows"), isBelow: cellAbove !== undefined });
    }
    column += count;
  }
  return cells;
}

// The cells that go on after this many rows.
function cellsBelow(cells, count) {
  const left = cells.map((cell) => ({ ...cell, rows: cell.rows - count })).filter(({ rows }) => rows > 0);
  return new Map(left.map((cell) => [cell.start, cell]));
}

// How many rows or columns a cell takes.
export const spanned = ({ attributes }, what) => Number(attributes[`table:number-${what}-spanned`]) || 1;

// Rows and cells can be in groups, but the ones of a table inside a cell are not of this one.
export function* tableItems(element, ...wanted) {
  for (const item of element.children) {
    if (wanted.includes(item.name)) yield item;
    else if (TABLE_GROUP.test(item.name)) yield* tableItems(item, ...wanted);
  }
}

// How many times a row or cell is there, and what to add to it if they are too many to show.
export function repeated({ attributes }, what) {
  const count = Math.max(1, Math.floor(Number(attributes[`table:number-${what}-repeated`])) || 1);
  return count > MOST_REPEATED ? { count, times: 1, note: ` (${count} times)` } : { count, times: count, note: "" };
}
