// Finds text that is in another place in the new file. A comparison goes from the start to the end of the two files, so
// for it this text was removed in one place and is new in the other one.

// Takes the items of the two files, lines or words, and which of them have no partner. Finds the runs of items that are
// only once on each side, at least `size` equal ones in a row. Then each run grows while isAlike(index, new index), and
// it counts if isEnough(index, count). Returns for each item its partner, or -1, on both sides.
export function findMoved(before, after, isAlone, isNewAlone, { size, isAlike, isEnough }) {
  const partners = new Int32Array(before.length).fill(-1);
  const newPartners = new Int32Array(after.length).fill(-1);
  const newPlaces = placesOf(after, isNewAlone, size);
  for (const [text, start] of placesOf(before, isAlone, size)) {
    const newStart = newPlaces.get(text) ?? -1;
    if (start === -1 || newStart === -1 || partners[start] !== -1 || newPartners[newStart] !== -1) continue;
    const isFree = (offset) => {
      const index = start + offset;
      const other = newStart + offset;
      if (partners[index] !== -1 || newPartners[other] !== -1) return false;
      return isAlone(index) && isNewAlone(other) && isAlike(index, other);
    };
    let from = 0;
    let to = 1;
    while (isFree(from - 1)) from--;
    while (isFree(to)) to++;
    if (!isEnough(start + from, to - from)) continue;
    for (let offset = from; offset < to; offset++) {
      partners[start + offset] = newStart + offset;
      newPartners[newStart + offset] = start + offset;
    }
  }
  return [partners, newPartners];
}

// Where each run of items without a partner starts, or -1 if it is there more than once.
function placesOf(items, isAlone, size) {
  const places = new Map();
  let run = 0;
  for (let index = 0; index < items.length; index++) {
    run = isAlone(index) ? run + 1 : 0;
    if (run < size) continue;
    const start = index - size + 1;
    const text = size === 1 ? items[index] : items.slice(start, index + 1).join("\n");
    places.set(text, places.has(text) ? -1 : start);
  }
  return places;
}

// The same text with another number in front of it, as when a clause goes to another place.
export const withoutNumber = (line) => line.replace(/^((?:#+|-) )?(?:\d+(?:\.\d+)*[.)]?|[a-z][.)])\s+/i, "$1");
