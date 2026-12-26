// What tables say about the cells that are joined with others: "[2 columns]" in one that takes the place of two, and
// "[merged above]" in one that is part of the cell above.

// Takes the rows of a table, each one as a list of cells { start, end, isBelow } with the columns of the file where the
// cell starts and ends. Adds `merged`, with the text above or an empty one.
export function addMerged(rows) {
  const widest = rows.reduce((most, cells) => (cells.length > most.length ? cells : most), []);
  const middles = widest.map(({ start, end }) => (start + end) / 2);
  return rows.map((cells) => {
    const usual = cells.length < widest.length ? middles : [];
    return cells.map((cell) => ({ ...cell, merged: mergedText(cell, usual) }));
  });
}

// The file has a new column each time that somebody moves the border of only one cell. So this counts the cells of the
// widest row that are above or below this one, by their `middles`: those are the columns that people see.
function mergedText({ start, end, isBelow }, middles) {
  const columns = middles.filter((middle) => middle > start && middle < end).length;
  return `${columns > 1 ? `[${columns} columns]` : ""}${isBelow ? "[merged above]" : ""}`;
}

export const withMerged = (merged, text) => (merged && text ? `${merged} ${text}` : merged || text);
