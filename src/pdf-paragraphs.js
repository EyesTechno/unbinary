// Joins the lines of a PDF that are one paragraph. A PDF only says where each letter goes, so a new word at the start
// of a paragraph moves the ends of all its lines. When it is one line, only that word changes.
import { PAGE_NUMBER } from "./page-numbers.js";
import { hasRightToLeft } from "./right-to-left.js";

// These are in sizes of the letters. How far two lines can start and still be of the same column, how far they can be
// without being an accident, and the narrowest column with paragraphs.
const SAME_COLUMN = 4;
const ALIGNED = 0.5;
const NARROWEST = 15;
// A larger gap between two words is the one between two cells of a table.
const CELL_GAP = 1.5;
// How different can be the sizes of two lines, and the spaces between them, in parts of one.
const SAME_SIZE = 0.1;
const SAME_SPACE = 0.15;
// A column with fewer lines than this does not say how wide it is.
const LEAST_LINES = 6;
// In a column of paragraphs, at least this part of the lines get near its end. It is not so in a list or a poem.
const LEAST_FULL = 0.3;
const NEAR_END = 0.85;
// How many paragraphs there can be between the two halves of one.
const MOST_BETWEEN = 20;

// What starts another paragraph, with an example. Many files do not say what letter their bullets are, and then they
// are "\ufffd".
const STARTS = [
  // "• Terms"
  /[-–—•◦▪‣●○■□*·\ufffd]/u,
  // "3. Terms", "2.1) Terms" and "(a) Terms"
  /\(?(?:\d+(?:\.\d+)*|[a-zA-Z]|[ivxIVX]+)[.)]/u,
  // "2.1 Terms"
  /\d+(?:\.\d+)+(?=\s\p{Lu})/u,
  // "Figure 2: Terms"
  /\p{Lu}\p{L}+\.? \d+(?:\.\d+)*[.:]/u,
];
const ITEM = new RegExp(`^(?:${STARTS.map(({ source }) => source).join("|")})\\s`, "u");
// A line of a table of contents: "Terms . . . . . 5".
const LEADERS = /(?:[.·_…] ?){4,}/;
const CONTENTS = /((?:[.·_…] ?){4,})(?:\d+|[ivxlc]+)$/;
// Languages that do not put spaces between words, and the letters that nobody can know, which most times are of them.
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef\ufffd]/u;
const HYPHEN = /(\p{L}+)[-\u2010\u00ad]$/u;

// `pages` has the lines of each page, as { text, place, edge }. Returns the paragraphs, each one as
// { text, page, lines, edge }, with the number of the page where it starts and how many lines it had. The lines of the
// margins have an edge, and they stay alone. The pages in `apart` never go on in the next one.
export function joinLines(pages, apart) {
  const spaces = spacesOf(pages);
  const paragraphs = [];
  let last;
  for (const line of linesInColumns(pages)) {
    if (line.edge) {
      paragraphs.push([line]);
      continue;
    }
    const isNear = (lines) => {
      const { page } = lines.at(-1);
      return page === line.page || (page === line.page - 1 && !apart.has(line.page));
    };
    if (!last || !isNear(last) || !goesOn(last, line, spaces)) {
      // Between the two halves of a paragraph there can be the notes of a page, or a picture with its title.
      last = paragraphs.slice(-MOST_BETWEEN).findLast((lines) => isNear(lines) && isCutBefore(lines, line));
    }
    if (!last) {
      last = [];
      paragraphs.push(last);
    }
    last.push(line);
  }
  const known = wordsOf(pages);
  return paragraphs.map((lines) => joined(lines, known));
}

// The lines with what their page says about them: the column where they are, where it ends, and the line below.
function linesInColumns(pages) {
  const columns = pages.map(columnsOf);
  const widths = widthsOf(columns.flat());
  return pages.flatMap((lines, page) => {
    const columnOf = new Map(columns[page].flatMap((column) => [...column.lines].map((line) => [line, column])));
    const ends = new Map(columns[page].map((column) => [column, endOf(column, widths)]));
    return lines.map((line, index) => {
      const column = columnOf.get(line);
      return { ...line, page, column, end: ends.get(column), following: lines[index + 1] };
    });
  });
}

// If a paragraph ends in the middle of a sentence at the end of a page or a column, and this line is the rest.
function isCutBefore(lines, line) {
  const last = lines.at(-1);
  if (!last.column || !line.column || !hasSameSize(last.place, line.place)) return false;
  const isJump = last.page !== line.page || last.place.height < line.place.height;
  return isJump && /^\p{Ll}/u.test(line.text) && !/[.:;!?]$/.test(last.text) && !isIndented(line) && isFull(last, line);
}

// If a line is the next one of the paragraph.
function goesOn(lines, line, spaces) {
  const last = lines.at(-1);
  if (!last.column || !line.column || !hasSameSize(last.place, line.place)) return false;
  if (ITEM.test(line.text) || !isFull(last, line)) return false;
  const space = last.place.height - line.place.height;
  const isJump = last.page !== line.page || space < 0;
  if (isJump) return !isIndented(line);
  // A title with letters a bit larger has more space around it.
  const usual = Math.min(...[last, line].map(({ place }) => spaces.get(sizeOf(place)) ?? 0));
  if (Math.abs(space - usual) > usual * SAME_SPACE) return false;
  // Only the first line can start in another place, before or after the others.
  const shift = Math.abs(line.place.left - last.place.left) / line.place.size;
  return shift < (lines.length === 1 ? SAME_COLUMN : ALIGNED);
}

// If the first word of the next line does not fit at the end of this one. If it does, somebody ended the line there.
function isFull({ text, place, end }, next) {
  if (end - place.left < NARROWEST * place.size) return false;
  const letter = (next.place.right - next.place.left) / next.text.length;
  const [word] = WITHOUT_SPACES.test(next.text[0]) ? next.text : next.text.split(/\s/, 1);
  const between = WITHOUT_SPACES.test(text.at(-1)) ? 0 : letter;
  return place.right + between + word.length * letter > end - letter / 2;
}

// At the top of a page or of a column, a paragraph that starts can only be known by the line below.
function isIndented({ place, following }) {
  if (!following?.place || !hasSameSize(place, following.place)) return false;
  return place.left > following.place.left + ALIGNED * place.size;
}

const hasSameSize = (one, other) => Math.abs(one.size - other.size) <= SAME_SIZE * one.size;
const sizeOf = ({ size }) => Math.round(size * 2) / 2;

const isText = ({ text, place, edge }) =>
  place &&
  !edge &&
  !place.isVertical &&
  place.gap < CELL_GAP * place.size &&
  !LEADERS.test(text) &&
  !hasRightToLeft(text);

// The groups of lines of a page that start more or less in the same place, with letters of the same size.
function columnsOf(lines) {
  const columns = [];
  const sorted = lines.filter(isText).sort((one, other) => one.place.left - other.place.left);
  for (const line of sorted) {
    const { left, right } = line.place;
    const isMine = ({ place }) => hasSameSize(place, line.place) && left - place.left < SAME_COLUMN * place.size;
    let column = columns.find(isMine);
    if (!column) {
      column = { place: line.place, left, right, lines: new Set() };
      columns.push(column);
    }
    column.lines.add(line);
    column.right = Math.max(column.right, right);
  }
  return columns;
}

// How wide the columns are for each size of letters. The ones with a few lines are as wide as the others.
function widthsOf(columns) {
  const widths = new Map();
  for (const { place, left, right, lines } of columns) {
    if (lines.size < LEAST_LINES) continue;
    const size = sizeOf(place);
    widths.set(size, [...(widths.get(size) ?? []), right - left]);
  }
  return new Map([...widths].map(([size, all]) => [size, middleOf(all)]));
}

const middleOf = (numbers) => numbers.sort((one, other) => one - other)[Math.floor(numbers.length / 2)];

// Where the lines of a column end, or its start if they are not of paragraphs.
function endOf({ place, left, right, lines }, widths) {
  if (lines.size < LEAST_LINES) return Math.max(right, left + (widths.get(sizeOf(place)) ?? 0));
  const near = left + (right - left) * NEAR_END;
  const full = [...lines].filter((line) => line.place.right > near).length;
  return full >= lines.size * LEAST_FULL ? right : left;
}

// The most common space between a line and the next one, for each size of letters.
function spacesOf(pages) {
  const counts = new Map();
  for (const lines of pages) {
    for (const [index, { place }] of lines.entries()) {
      const next = lines[index + 1]?.place;
      if (!place || !next || !hasSameSize(place, next) || next.height >= place.height) continue;
      const size = sizeOf(next);
      const space = Math.round((place.height - next.height) * 5) / 5;
      if (!counts.has(size)) counts.set(size, new Map());
      counts.get(size).set(space, (counts.get(size).get(space) ?? 0) + 1);
    }
  }
  return new Map([...counts].map(([size, all]) => [size, mostCommon(all)]));
}

const mostCommon = (counts) => [...counts].reduce((best, one) => (one[1] > best[1] ? one : best))[0];

// The words that are whole in some line, so without the two halves of the ones that were cut.
function wordsOf(pages) {
  const words = new Set();
  let isCut = false;
  for (const { text, edge } of pages.flat()) {
    if (edge) continue;
    const found = text.toLowerCase().match(/[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*/gu) ?? [];
    if (isCut) found.shift();
    isCut = HYPHEN.test(text);
    if (isCut) found.pop();
    for (const word of found) words.add(word);
  }
  return words;
}

function joined(lines, known) {
  let text = "";
  for (const line of lines) text = text ? withNext(text, line.text.trimStart(), known) : line.text;
  const [{ page, edge }] = lines;
  return { text: text.replace(CONTENTS, `$1${PAGE_NUMBER}`), page, lines: lines.length, edge };
}

function withNext(text, next, known) {
  if (WITHOUT_SPACES.test(text.at(-1)) && WITHOUT_SPACES.test(next[0])) return text + next;
  const [, start] = HYPHEN.exec(text) ?? [];
  const [rest] = /^\p{Ll}[\p{L}\p{M}]*/u.exec(next) ?? [];
  if (!start || !rest) return `${text} ${next}`;
  return (isPartOfWord(start, rest, known) ? text : text.slice(0, -1)) + next;
}

// If a hyphen at the end of a line is of the word, as in "well-known", and not only there because the line ended. The
// file does not say it, but the word can be somewhere else, or its two halves.
function isPartOfWord(start, rest, known) {
  const [one, other] = [start.toLowerCase(), rest.toLowerCase()];
  if (known.has(`${one}-${other}`)) return true;
  return !known.has(one + other) && known.has(one) && known.has(other);
}
