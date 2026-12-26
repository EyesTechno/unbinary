import { child, contents } from "./office.js";

const SKIP = new Set(["w:tblPr", "w:tcPr", "w:sdtPr"]);

// The rows of a table as { properties, cells }, where each cell is { element, merged }, and `merged` is a text such as
// "[2 columns]" if it is joined with others.
export function readTable(table) {
  const rows = [...itemsOf(table, "w:tr")].map(readRow);
  const widest = rows.reduce((most, { cells }) => (cells.length > most.length ? cells : most), []);
  const middles = widest.map(({ start, end }) => (start + end) / 2);
  return rows.map(({ properties, cells }) => {
    const usual = cells.length < widest.length ? middles : [];
    return { properties, cells: cells.map((cell) => ({ element: cell.element, merged: mergedText(cell, usual) })) };
  });
}

// Rows and cells can be inside others, such as content controls, but not inside another table.
function* itemsOf(element, name) {
  for (const item of contents(element, SKIP)) {
    if (item.name === name) yield item;
    else if (item.name !== "w:tbl" && item.name !== "w:p") yield* itemsOf(item, name);
  }
}

// Where each cell starts and ends, in the columns of the file.
function readRow(row) {
  const properties = child(row, "w:trPr");
  let start = numberIn(properties, "w:gridBefore", 0);
  const cells = [];
  for (const element of itemsOf(row, "w:tc")) {
    const end = start + numberIn(child(element, "w:tcPr"), "w:gridSpan", 1);
    cells.push({ element, start, end });
    start = end;
  }
  return { properties, cells };
}

const numberIn = (properties, name, usual) => Number(child(properties, name)?.attributes["w:val"]) || usual;

// The file has a new column each time that somebody moves the border of only one cell. So this counts the cells of the
// widest row that are above or below this one, by their `middles`: those are the columns that people see.
function mergedText({ element, start, end }, middles) {
  const columns = middles.filter((middle) => middle > start && middle < end).length;
  const vertical = child(child(element, "w:tcPr"), "w:vMerge");
  const isBelow = vertical !== undefined && vertical.attributes["w:val"] !== "restart";
  return `${columns > 1 ? `[${columns} columns]` : ""}${isBelow ? "[merged above]" : ""}`;
}
