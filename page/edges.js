// The lines of a PDF that do not move with its words: the ones at the top and at the bottom of its pages, and the
// pictures, links and fields.
import { isTitle } from "./diff.js";

// How many lines at the top and at the bottom of a page can be there on every page.
const EDGE = 3;
const NUMBER = /\d+/g;
const EXTRA = /^\[(image|link|field|comment|note)\b/;

// Returns a function for each text that says if a line is one to leave out: the ones at the edges that say the same in
// both, and the links and others that both have. If an edge changed, only the first page shows it.
export function leaveOut(before, after) {
  const old = { edges: readEdges(before), extras: readExtras(before) };
  const now = { edges: readEdges(after), extras: readExtras(after) };
  return [linesToLeave(old, now), linesToLeave(now, old)].map((lines) => (line) => lines.has(line));
}

function linesToLeave(mine, theirs) {
  const left = new Set();
  const add = (lines) => {
    for (const line of lines) left.add(line);
  };
  for (const [meaning, lines] of mine.edges) add(theirs.edges.has(meaning) ? lines : lines.slice(1));
  for (const [text, lines] of mine.extras) {
    if (theirs.extras.get(text)?.length === lines.length) add(lines);
  }
  return left;
}

// The lines that are at the edge of many pages, such as "Page 2 of 9". The words go around them when they move to
// another page. Returns the lines of each one by what it says, with a sign for the number of the page and for how many
// there are.
function readEdges(lines) {
  const pages = readPages(lines);
  // The lines that are the same except for their numbers.
  const groups = new Map();
  for (const [page, all] of pages.entries()) {
    for (const line of new Set([...all.slice(0, EDGE), ...all.slice(-EDGE)])) {
      const shape = lines[line].replace(NUMBER, "#");
      if (!groups.has(shape)) groups.set(shape, []);
      groups.get(shape).push({ line, page, numbers: lines[line].match(NUMBER)?.map(Number) ?? [] });
    }
  }
  const edges = new Map();
  for (const [shape, found] of groups) {
    const count = new Set(found.map(({ page }) => page)).size;
    if (count < 2) continue;
    const meaning = meaningOf(shape, found, pages.length);
    if (meaning.includes("<other>")) continue;
    // With the number of the page, a few pages are enough, because each chapter can have its own.
    const isEdge = count >= pages.length / 2 || (count > 2 && meaning.includes("<page>"));
    if (isEdge)
      edges.set(
        meaning,
        found.map(({ line }) => line),
      );
  }
  return edges;
}

// The lines of text of each page. After them come its pictures and links.
function readPages(lines) {
  const pages = [];
  for (const [line, text] of lines.entries()) {
    if (text === "== Page") pages.push([]);
    else if (isTitle(text)) break;
    else if (text.trim() && !/^[[(]/.test(text)) pages.at(-1)?.push(line);
  }
  return pages;
}

// What each number of some lines is: always the same, how many pages there are, the number of the page or another
// thing.
function meaningOf(shape, found, pageCount) {
  let at = 0;
  return shape.replaceAll("#", () => {
    const values = found.map(({ page, numbers }) => ({ value: numbers[at], first: numbers[at] - page }));
    at++;
    const [{ value, first }] = values;
    if (values.every((one) => one.value === value)) return value === pageCount ? "<count>" : `${value}`;
    return values.every((one) => one.first === first) ? "<page>" : "<other>";
  });
}

// The pictures, links and fields that come after the text of each page.
function readExtras(lines) {
  const extras = new Map();
  for (const [line, text] of lines.entries()) {
    if (EXTRA.test(text)) extras.set(text, [...(extras.get(text) ?? []), line]);
  }
  return extras;
}
