import { File } from "../src/file.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { toText } from "../src/text.js";
import { findChanges, isTitle, markWords, pairLines, writeDiff } from "./diff.js";
import { compareFlow } from "./flow.js";
import { withMemory } from "./memory.js";
import { Moves, SHEETS, cellsOf, readSheets, sheetKeys, valuesOf } from "./sheets.js";

// Less than in the command line, because a page has less memory.
LIMITS.unpackedBytes = 150 * 1024 * 1024;

// The sections where every line is the checksum of something, for those formats where the page tells them in its own way.
const CHECKSUMS = { default: "== Parts", pdf: "== Pages", zip: undefined };
// How many equal lines there are around a change.
const CONTEXT = 3;
// Fewer equal lines than this are not worth a button.
const SHORTEST_GAP = 4;
// How much of a line the page shows.
const LONGEST_SHOWN = 10_000;

// The reasons that only the page has.
export const ONLY_COMMAND = "it is of a kind that only the command line reads";

// Reads a file with the same code as the command line. Returns { id, lines, parts }, or { problem } with the reason.
export function readFile(bytes, formats) {
  let id;
  const known = formats.map((format) => ({
    ...format,
    lines(file) {
      id = format.id;
      if (id === "sqlite" || bytes.toString("latin1", 0, 4) === "wOF2") throw new Unreadable(ONLY_COMMAND);
      return format.lines(file);
    },
  }));
  try {
    if (bytes.length > LIMITS.fileBytes) throw new Unreadable("it is too large");
    // Halves of letters become the same as in the output of the command line.
    const text = Buffer.from(withMemory(() => toText(new File(bytes), known))).toString();
    return split(text, id);
  } catch (error) {
    return { problem: error instanceof Unreadable ? error.message : "it is damaged" };
  }
}

function split(text, id) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  // Files that already are text do not have a checksum.
  if (lines.at(-2) !== "== File") return { id, lines, parts: new Map() };
  lines.splice(-3);
  const title = id in CHECKSUMS ? CHECKSUMS[id] : CHECKSUMS.default;
  const at = title === undefined ? -1 : lines.lastIndexOf(title);
  if (at === -1) return { id, lines, parts: new Map() };
  const parts = lines.splice(at).slice(1);
  if (lines.at(-1) === "") lines.pop();
  return { id, lines, parts: new Map(parts.map((line, index) => (id === "pdf" ? [index + 1, line] : cutName(line)))) };
}

function cutName(line) {
  const [, name, rest] = /^(.*) (\d+ bytes [\da-f]+)$/.exec(line) ?? [undefined, line, ""];
  return [name, rest];
}

// Two files that can be read, ready to show.
export class Comparison {
  #before;
  #after;
  // The numbers of the rows in both, and where they moved, if the two files are spreadsheets.
  #sheets;
  #moves;
  // The number of each page or slide, by the line of its title.
  #titles;
  // All the lines of the two files in the order of the result: { from, newFrom, count } for lines that are the same, and
  // [index, new index] for a line that changed. One of them is undefined if the line is new or was removed. If one is a
  // PDF, { old, now } has the lines that changed, as compareFlow gives them.
  #steps = [];
  #rows;

  constructor(before, after) {
    this.#before = before.lines;
    this.#after = after.lines;
    this.#titles = [before.lines, after.lines].map(numberTitles);
    if (before.id === "pdf" || after.id === "pdf") this.#steps = compareFlow(before.lines, after.lines, before.id !== after.id);
    else if (SHEETS.has(before.id) && SHEETS.has(after.id)) this.#compareSheets();
    else this.#compareLines();
    this.parts = compareParts(before.parts, after.parts);
    this.#rows = this.#makeRows();
  }

  #compareLines() {
    const [before, after] = [this.#before, this.#after];
    this.#addSteps(findChanges(before, after), before, after);
  }

  #compareSheets() {
    const [before, after] = [this.#before, this.#after];
    this.#sheets = [readSheets(before), readSheets(after)];
    const changes = findChanges(...[before, after].map((lines, side) => sheetKeys(lines, this.#sheets[side])));
    this.#addSteps(changes, ...[before, after].map((lines, side) => lines.map((line, index) => (this.#sheets[side].numbers[index] > 0 ? valuesOf(line) : line))));
    // With the rows that have a partner, a formula is the same if its references only followed them.
    const steps = this.#steps.flatMap((step) => (Array.isArray(step) ? [step] : Array.from({ length: step.count }, (_, at) => [step.from + at, step.newFrom + at])));
    this.#moves = new Moves(...this.#sheets, steps.filter((step) => !step.includes(undefined)));
    this.#steps = [];
    for (const [index, newIndex] of steps) {
      if (index !== undefined && newIndex !== undefined && this.#moves.follow(before[index], index) === after[newIndex]) this.#addSame(index, newIndex, 1);
      else this.#steps.push([index, newIndex]);
    }
  }

  // The texts are the ones to find the line that each one became.
  #addSteps(changes, before, after) {
    let [at, newAt] = [0, 0];
    for (const { from, to, newFrom, newTo } of changes) {
      this.#addSame(at, newAt, from - at);
      for (const [index, newIndex] of pairLines(before.slice(from, to), after.slice(newFrom, newTo))) {
        this.#steps.push([index === undefined ? undefined : from + index, newIndex === undefined ? undefined : newFrom + newIndex]);
      }
      [at, newAt] = [to, newTo];
    }
    this.#addSame(at, newAt, this.#before.length - at);
  }

  #addSame(from, newFrom, count) {
    if (count === 0) return;
    const last = this.#steps.at(-1);
    if (last?.count && last.from + last.count === from && last.newFrom + last.count === newFrom) last.count += count;
    else this.#steps.push({ from, newFrom, count });
  }

  // How many lines changed, are new or are gone, and in which sections.
  summary() {
    const count = (isCounted) => {
      const counts = { changed: 0, added: 0, removed: 0 };
      const sections = new Map();
      const [titles, newTitles] = [titlesOf(this.#before, this.#titles[0]), titlesOf(this.#after, this.#titles[1])];
      for (const [index, newIndex] of this.#changedLines()) {
        const [line, newLine] = [this.#before[index], this.#after[newIndex]];
        if (!isCounted(line, newLine)) continue;
        counts[line === undefined ? "added" : newLine === undefined ? "removed" : "changed"]++;
        const title = newLine === undefined ? titles(index) : newTitles(newIndex);
        sections.set(title, (sections.get(title) ?? 0) + 1);
      }
      return { ...counts, sections: [...sections] };
    };
    const summary = count((line, newLine) => line || newLine);
    // Empty lines only count if there is nothing else.
    return summary.sections.length > 0 ? summary : count(() => true);
  }

  *#changedLines() {
    for (const step of this.#steps) {
      if (step.old) {
        const now = step.now.filter(({ pieces }) => pieces);
        for (let at = 0; at < Math.max(step.old.length, now.length); at++) yield [step.old[at]?.index, now[at]?.index];
      } else if (!step.count) yield step;
    }
  }

  // The next rows, at least this many if there are.
  next(count) {
    const rows = [];
    while (rows.length < count) {
      const { value, done } = this.#rows.next();
      if (done) return { rows, isLast: true };
      rows.push(value);
    }
    return { rows, isLast: false };
  }

  // Lines of the new file.
  equalRows(from, count) {
    return this.#after.slice(from, from + count).map((_, index) => this.#sameRow(from + index));
  }

  write(names) {
    return writeDiff(names, this.#before, this.#after, findChanges(this.#before, this.#after));
  }

  *#makeRows() {
    const last = this.#steps.length - 1;
    if (last === 0 && this.#steps[0].count) return;
    for (const [at, step] of this.#steps.entries()) {
      if (!step.count) {
        if (step.old) {
          for (const { pieces } of step.old) yield { kind: "removed", ...cutPieces(pieces) };
          for (const { index, pieces } of step.now) yield pieces ? { kind: isTitle(this.#after[index]) ? "title" : "added", ...cutPieces(pieces) } : this.#sameRow(index);
        } else yield* this.#changedRows(...step);
        continue;
      }
      const end = step.newFrom + step.count;
      const from = Math.min(end, step.newFrom + (at === 0 ? 0 : CONTEXT));
      const to = Math.max(from, end - (at === last ? 0 : CONTEXT));
      for (let index = step.newFrom; index < from; index++) yield this.#sameRow(index);
      yield* this.#makeGap(from, to);
      for (let index = to; index < end; index++) yield this.#sameRow(index);
    }
  }

  // The lines that are equal, and the title of the section where the next ones are.
  *#makeGap(from, to) {
    if (to - from < SHORTEST_GAP) {
      for (let at = from; at < to; at++) yield this.#sameRow(at);
      return;
    }
    let title = to - 1;
    while (title >= from && !isTitle(this.#after[title])) title--;
    yield { kind: "gap", from, count: to - from };
    if (title >= from && to < this.#after.length) yield { ...this.#sameRow(title), isRepeated: true };
  }

  *#changedRows(index, newIndex) {
    const [line, newLine] = [this.#before[index], this.#after[newIndex]];
    const [old, now] = line === undefined || newLine === undefined ? [[[line, false]], [[newLine, false]]] : this.#mark(index, newIndex);
    if (line !== undefined) yield { kind: "removed", number: this.#numberOf(0, index), ...cutPieces(old) };
    if (newLine !== undefined) yield { kind: "added", number: this.#numberOf(1, newIndex), ...cutPieces(now) };
  }

  #mark(index, newIndex) {
    const [line, newLine] = [this.#before[index], this.#after[newIndex]];
    if (!this.#sheets) return markWords(line, newLine);
    const followed = this.#moves.follow(line, index);
    if (this.#sheets[0].numbers[index] === 0 || this.#sheets[1].numbers[newIndex] === 0) return markWords(line, newLine, followed);
    return markCells(cellsOf(line), cellsOf(newLine), cellsOf(followed));
  }

  get hasNumbers() {
    return Boolean(this.#sheets);
  }

  // The number of a row of a spreadsheet, if it is one.
  #numberOf = (side, index) => this.#sheets?.[side].numbers[index] || undefined;

  #sameRow(index) {
    const line = this.#titles[1].get(index) ?? this.#after[index];
    return { kind: isTitle(line) ? "title" : "same", number: this.#numberOf(1, index), ...cutPieces([[line, false]]) };
  }
}

// The same as markWords for the cells of two rows, so that a new column is not a change in the cells after it.
function markCells(before, after, followed) {
  const marked = [[], []];
  // Without a word in common, all of the cell is marked.
  const add = (side, [column, text], pieces = [[text, true]]) => marked[side].push([column, false], ...pieces);
  let [at, newAt] = [0, 0];
  const addSame = (to) => {
    for (; at < to; at++, newAt++) {
      add(0, before[at], [[before[at][1], false]]);
      add(1, after[newAt], [[after[newAt][1], false]]);
    }
  };
  const textOf = ([, text]) => text;
  for (const { from, to, newFrom, newTo } of findChanges(followed.map(textOf), after.map(textOf))) {
    addSame(from);
    for (; at < to || newAt < newTo; at++, newAt++) {
      const pair = at < to && newAt < newTo ? markWords(before[at][1], after[newAt][1], followed[at][1]) : [];
      const [old, now] = pair.flat().some(([, isChanged]) => isChanged) ? pair : [];
      if (at < to) add(0, before[at], old);
      if (newAt < newTo) add(1, after[newAt], now);
    }
    [at, newAt] = [to, newTo];
  }
  addSame(before.length);
  return marked;
}

// { pieces, hidden } with how many characters are not shown.
function cutPieces(all) {
  const pieces = [];
  let left = LONGEST_SHOWN;
  let hidden = 0;
  for (const [text, isChanged] of all) {
    const shown = text.slice(0, left);
    if (shown) pieces.push([shown, isChanged]);
    hidden += text.length - shown.length;
    left -= shown.length;
  }
  return { pieces, hidden };
}

// "== Page" and "== Slide: Plans" as "== Page 3" and "== Slide 3: Plans". The command line does not say the number, because
// then one new page would change all the ones after it.
function numberTitles(lines) {
  const titles = new Map();
  for (const [index, line] of lines.entries()) if (/^== (Page$|Slide(:|$))/.test(line)) titles.set(index, line.replace(/^== \w+/, `$& ${titles.size + 1}`));
  return titles;
}

// Returns a function that gives the title of the section of each line, for lines in order.
function titlesOf(lines, titles) {
  let at = -1;
  let title = "";
  return (index) => {
    while (at < index) if (isTitle(lines[++at])) title = titles.get(at) ?? lines[at];
    return title;
  };
}

function compareParts(before, after) {
  const parts = [];
  for (const [name, content] of after) {
    if (!before.has(name)) parts.push({ name, kind: "added" });
    else if (before.get(name) !== content) parts.push({ name, kind: "changed" });
  }
  for (const name of before.keys()) if (!after.has(name)) parts.push({ name, kind: "removed" });
  return parts;
}
