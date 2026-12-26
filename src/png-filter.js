// Each row of a PNG, and of some data in a PDF, is stored as its difference with what is on the left and above.

const LEFT = 1;
const ABOVE = 2;
const AVERAGE = 3;
const NEAREST = 4;

// Changes a row to what it was. `step` is how many bytes there are from one pixel to the next.
export function undoFilter(kind, row, previous, step) {
  const { length } = row;
  if (kind === LEFT) {
    for (let at = step; at < length; at++) row[at] += row[at - step];
  } else if (kind === ABOVE) {
    for (let at = 0; at < length; at++) row[at] += previous[at];
  } else if (kind === AVERAGE) {
    for (let at = 0; at < length; at++) row[at] += ((at < step ? 0 : row[at - step]) + previous[at]) >> 1;
  } else if (kind === NEAREST) {
    for (let at = 0; at < length; at++) {
      const left = at < step ? 0 : row[at - step];
      const corner = at < step ? 0 : previous[at - step];
      row[at] += nearest(left, previous[at], corner);
    }
  }
}

export const isFilter = (kind) => kind <= NEAREST;

// The one that is closest to left + above - corner.
function nearest(left, above, corner) {
  const toLeft = Math.abs(above - corner);
  const toAbove = Math.abs(left - corner);
  const toCorner = Math.abs(left + above - 2 * corner);
  if (toLeft <= toAbove && toLeft <= toCorner) return left;
  return toAbove <= toCorner ? above : corner;
}
