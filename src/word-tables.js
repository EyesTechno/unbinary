import { addMerged } from "./merged-cells.js";
import { child, contents } from "./office.js";

const SKIP = new Set(["w:tblPr", "w:tcPr", "w:sdtPr"]);

// The rows of a table as { properties, cells }, where each cell is { element, merged }, and `merged` is a text such as
// "[2 columns]" if it is joined with others.
export function readTable(table) {
  const rows = [...itemsOf(table, "w:tr")];
  const cells = addMerged(rows.map(readCells));
  return rows.map((row, index) => ({ properties: child(row, "w:trPr"), cells: cells[index] }));
}

// Rows and cells can be inside others, such as content controls, but not inside another table.
function* itemsOf(element, name) {
  for (const item of contents(element, SKIP)) {
    if (item.name === name) yield item;
    else if (item.name !== "w:tbl" && item.name !== "w:p") yield* itemsOf(item, name);
  }
}

// Where each cell starts and ends, in the columns of the file.
function readCells(row) {
  let start = numberIn(child(row, "w:trPr"), "w:gridBefore", 0);
  const cells = [];
  for (const element of itemsOf(row, "w:tc")) {
    const properties = child(element, "w:tcPr");
    const vertical = child(properties, "w:vMerge");
    const isBelow = vertical !== undefined && vertical.attributes["w:val"] !== "restart";
    const end = start + numberIn(properties, "w:gridSpan", 1);
    cells.push({ element, start, end, isBelow });
    start = end;
  }
  return cells;
}

const numberIn = (properties, name, usual) => Number(child(properties, name)?.attributes["w:val"]) || usual;
