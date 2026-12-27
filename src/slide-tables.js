import { addMerged } from "./merged-cells.js";
import { isTrue, textOf } from "./office.js";

// The cells of each row of a table, as { element, merged }, where `merged` is a text such as "[2 columns]" if the cell
// is joined with others.
export function readTable(table) {
  const rows = table.children.filter(({ name }) => name === "a:tr");
  return addMerged(rows.map(readCells));
}

function readCells(row) {
  const cells = [];
  const columns = row.children.filter(({ name }) => name === "a:tc");
  for (const [start, element] of columns.entries()) {
    const { hMerge, vMerge } = element.attributes;
    const before = cells.at(-1);
    // This one is under the cell before it. PowerPoint leaves it empty, but other programs can forget text there.
    if (before && isTrue(hMerge) && !textOf(element)) before.end = start + 1;
    else cells.push({ element, start, end: start + 1, isBelow: isTrue(vMerge) });
  }
  return cells;
}
