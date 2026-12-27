// Finds the headers and footers of a PDF, which are lines like the others for the file. They are in the middle of the
// text that goes on in the next page, and the number of the page changes in all the ones after a new page.
import { PAGE_NUMBER } from "./page-numbers.js";

// How many lines a header or a footer can have.
const MOST_LINES = 3;
// How far apart can the same line be in two pages.
const SAME_HEIGHT = 2;
// A line with the number of the page is in the margin if this many pages have one. The others have to be in a third of
// the pages, because the ones on the left can be different from the ones on the right.
const LEAST_NUMBERS = 3;
const LEAST_PART = 1 / 3;
const NUMBER = /\d+/g;
// The first number of "7/20", as numbersByPlace writes its place.
const OF_SLIDE = /^0 of # ?\/ ?#$/;

// `pages` has the lines of each page, as { text, place }. Returns them with `edge` in the ones of the margins, which is
// "header" or "footer", and with "[number]" there in place of the number of the page.
export function markMargins(pages) {
  const marked = pages.map((lines) => [...lines]);
  markEdge(marked, "header", (one, other) => other.height - one.height);
  markEdge(marked, "footer", (one, other) => one.height - other.height);
  return marked;
}

// From the outside to the inside. `compare` puts the outer lines first.
function markEdge(pages, edge, compare) {
  for (let round = 0; round < MOST_LINES; round++) {
    const outer = pages.map((lines, page) => outerLine(lines, page, compare)).filter(Boolean);
    const found = marginLines(outer, pages.length);
    if (found.size === 0) break;
    for (const [{ line, page }, text] of found) pages[page][pages[page].indexOf(line)] = { ...line, text, edge };
  }
}

function outerLine(lines, page, compare) {
  const placed = lines.filter(({ place, edge }) => place && !edge);
  if (placed.length === 0) return undefined;
  const line = placed.reduce((best, one) => (compare(one.place, best.place) < 0 ? one : best));
  return { line, page, height: Math.round(line.place.height / SAME_HEIGHT) };
}

// The outer lines that are in the margin, with the text to show for each one.
function marginLines(outer, pageCount) {
  const numbers = pageNumbers(outer, pageCount);
  const groups = new Map();
  for (const item of outer) {
    const shown = numbers.get(item);
    const text = item.line.text.replace(NUMBER, (number, at) => shown?.get(at) ?? number);
    const key = `${item.height} ${text}`;
    if (!groups.has(key)) groups.set(key, { text, isNumbered: Boolean(shown), items: [] });
    groups.get(key).items.push(item);
  }
  const least = Math.max(2, pageCount * LEAST_PART);
  const found = [...groups.values()].filter(({ isNumbered, items }) => isNumbered || items.length >= least);
  return new Map(found.flatMap(({ text, items }) => items.map((item) => [item, text])));
}

// Which numbers of these lines are the one of the page: for each line that has one, what to show for the number that
// starts at each place of its text.
function pageNumbers(outer, pageCount) {
  const least = Math.max(2, Math.min(LEAST_NUMBERS, pageCount));
  // Next to words, a number that is far from the one of the page is something else, as in "Invoice 1041".
  const isFar = ([{ item, page, value }]) => /\p{L}/u.test(item.line.text) && Math.abs(value - page - 1) > pageCount;
  const isCounting = (run) => run.length >= least && run[0].value < run.at(-1).value && !isFar(run);
  const shown = new Map();
  for (const { numbers, isOfSlide } of numbersByPlace(outer)) {
    for (const run of countingRuns(numbers, isOfSlide).filter(isCounting)) {
      const text = isOfSlide ? PAGE_NUMBER : numberText(run);
      for (const { item, at } of run) shown.set(item, (shown.get(item) ?? new Map()).set(at, text));
    }
  }
  return shown;
}

// The numbers that are in the same place of the page and of the line: at its start, at its end, or between the same
// words. Returns a list of { numbers, isOfSlide }, with each number as { item, page, value, at }, and if they are the
// first one of lines such as "7/20".
function numbersByPlace(outer) {
  const groups = new Map();
  for (const item of outer) {
    const { text } = item.line;
    const words = text.replace(NUMBER, "#");
    for (const [index, { 0: digits, index: at }] of [...text.matchAll(NUMBER)].entries()) {
      const places = [`${index} of ${words}`];
      if (at === 0) places.push("start");
      if (at + digits.length === text.length) places.push("end");
      for (const place of places) {
        const key = `${item.height} ${place}`;
        if (!groups.has(key)) groups.set(key, { numbers: [], isOfSlide: OF_SLIDE.test(place) });
        groups.get(key).numbers.push({ item, page: item.page, value: Number(digits), at });
      }
    }
  }
  return groups.values();
}

// The pieces of a list where the number goes up one for each page. A slide that shows something new in several steps
// has the same one in all of them, and others do not count. In other places, that could be the number of a chapter.
function countingRuns(numbers, isOfSlide) {
  const runs = [];
  for (const number of numbers) {
    const last = runs.at(-1)?.at(-1);
    const isNext = isOfSlide ? number.value >= last?.value : number.value - number.page === last?.value - last?.page;
    if (isNext) runs.at(-1).push(number);
    else runs.push([number]);
  }
  return runs;
}

// If the numbers do not start at the first page of the file, how far they are from it.
function numberText([{ page, value }]) {
  const shift = value - page - 1;
  if (shift === 0) return PAGE_NUMBER;
  return shift > 0 ? `[number + ${shift}]` : `[number - ${-shift}]`;
}
