import { File } from "../src/file.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { Phrase } from "../src/phrase.js";
import { toText } from "../src/text.js";
import { alike, findChanges, isTitle, markWords, pairLines, wordsIn } from "./diff.js";
import { compareFlow } from "./flow.js";
import { withMemory } from "./memory.js";
import { findMoved, withoutNumber } from "./moved.js";
import { Moves, SHEETS, cellsOf, readSheets, sheetKeys, valuesOf } from "./sheets.js";
import { translatePieces } from "./translate.js";

// Less than in the command line, because a page has less memory.
LIMITS.unpackedBytes = 150 * 1024 * 1024;

// The sections where every line is the checksum of something, for those formats where the page tells them in its own
// way.
const CHECKSUMS = { default: "== Parts", pdf: "== Pages", zip: undefined };
// How many equal lines there are around a change.
const CONTEXT = 3;
// The formats where the headings start with "# " and the items of a list with "- ", and where a change that somebody
// tracked is {+new+} or [-old-].
const DOCUMENTS = new Set(["word", "word-old", "rtf", "opendocument-text", "epub"]);
const MARK = /^( *)(?:(#{1,6})|-) /;
const TRACKED = /\{\+.*\+\}|\[-.*-\]/;
// Fewer equal lines than this are not worth a button.
const SHORTEST_GAP = 4;
// A text that is in another place counts as moved from this many words. Shorter ones can be there by chance.
const LEAST_MOVED = 4;
// How alike two lines have to be, from 0 to 1, if somebody also changed one between others that moved.
const LEAST_ALIKE = 0.6;
// How much of a line the page shows.
const LONGEST_SHOWN = 10_000;

// The reasons that only the page has.
export const ONLY_COMMAND = "it is of a kind that only the command line reads";

// Reads a file with the same code as the command line. Returns { id, lines, parts, phrases }, or { problem } with the
// reason. `phrases` has the lines that are in the words of unbinary and not only of the file, by their number.
export function readFile(bytes, formats) {
  let id;
  let phrases;
  const known = formats.map((format) => ({
    ...format,
    *lines(file) {
      id = format.id;
      phrases = new Map();
      if (id === "sqlite" || bytes.toString("latin1", 0, 4) === "wOF2") throw new Unreadable(ONLY_COMMAND);
      let at = 0;
      // The page has the two versions, so it can follow what moved to another place.
      for (const line of format.linesInPlace ? format.linesInPlace(file) : format.lines(file)) {
        if (line instanceof Phrase) phrases.set(at, line);
        at++;
        yield line;
      }
    },
  }));
  try {
    if (bytes.length > LIMITS.fileBytes) throw new Unreadable("it is too large");
    // Halves of letters become the same as in the output of the command line.
    const text = Buffer.from(withMemory(() => toText(new File(bytes), known))).toString();
    return { ...split(text, id), phrases };
  } catch (error) {
    return { problem: error instanceof Unreadable ? error.message : "it is damaged" };
  }
}

function split(text, id) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  // Files that already are text do not have a checksum.
  if (lines.at(-2) !== "== File") return { id, lines, parts: [] };
  lines.splice(-3);
  const title = id in CHECKSUMS ? CHECKSUMS[id] : CHECKSUMS.default;
  const at = title === undefined ? -1 : lines.lastIndexOf(title);
  if (at === -1) return { id, lines, parts: [] };
  const parts = lines.splice(at).slice(1);
  if (lines.at(-1) === "") lines.pop();
  // The pages of a PDF have a number, and the parts of the others a name.
  const named = parts.map((line, index) => (id === "pdf" ? [index + 1, line] : cutName(line)));
  return { id, lines, parts: named };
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
  // If each one is a document with headings and lists.
  #isDocument;
  // The number of each page or slide, by the line of its title.
  #titles;
  #phrases;
  #translations;
  // All the lines of the two files in the order of the result: { from, newFrom, count } for lines that are the same,
  // and [index, new index] for a line that changed. One of them is undefined if the line is new or was removed. For
  // lines that moved, { left, isUp } has them where they were and { arrived, from, isUp } has each one where it is now.
  // If one of the files is a PDF, { old, now } has the lines that changed, as compareFlow gives them.
  #steps = [];
  #rows;

  // `translations` has the texts of the page for the phrases, by their id.
  constructor(before, after, translations = {}) {
    this.#phrases = [before.phrases, after.phrases];
    this.#translations = translations;
    this.#before = before.lines;
    this.#after = after.lines;
    this.#isDocument = [before, after].map(({ id }) => DOCUMENTS.has(id));
    this.#titles = [before.lines, after.lines].map(numberTitles);
    const isMixed = before.id !== after.id;
    if (before.id === "pdf" || after.id === "pdf") this.#steps = compareFlow(before.lines, after.lines, isMixed);
    else if (SHEETS.has(before.id) && SHEETS.has(after.id)) this.#compareSheets();
    else this.#compareLines();
    this.parts = compareParts(before.parts, after.parts);
    this.looks = before.id === "pdf" && after.id === "pdf" ? this.#findLooks() : [];
    const hasTracked = (lines) => lines.some((line) => TRACKED.test(line));
    this.tracked = [before, after].map(({ lines }, side) => this.#isDocument[side] && hasTracked(lines));
    this.#rows = this.#makeRows();
  }

  // The pages of a PDF that are drawn in another way and have the same text.
  #findLooks() {
    const pagesOf = (lines) =>
      lines
        .join("\n")
        .split(/^== Page$/m)
        .slice(1);
    const pages = pagesOf(this.#before);
    const newPages = pagesOf(this.#after);
    const hasSameText = (number) => pages[number - 1]?.trim() === newPages[number - 1]?.trim();
    const changed = this.parts.filter(({ kind }) => kind === "changed").map(({ name }) => name);
    return changed.filter(hasSameText);
  }

  #compareLines() {
    const lines = [this.#before, this.#after];
    this.#addSteps(findChanges(...lines), lines, lines);
  }

  #compareSheets() {
    const [before, after] = [this.#before, this.#after];
    this.#sheets = [readSheets(before), readSheets(after)];
    const keys = [before, after].map((lines, side) => sheetKeys(lines, this.#sheets[side]));
    let steps = this.#pairRows(keys);
    // Now the lines about places, such as [format A1:B9] bold, can also find their partner, if the rows took them
    // along.
    const isRow = (index) => this.#sheets[0].numbers[index] > 0;
    const followed = keys[0].map((key, index) => (isRow(index) ? key : this.#moves.follow(before[index], index)));
    if (followed.some((key, index) => key !== keys[0][index])) steps = this.#pairRows([followed, keys[1]]);
    this.#steps = [];
    for (const step of steps) {
      const [index, newIndex] = Array.isArray(step) ? step : [];
      const isPair = index !== undefined && newIndex !== undefined;
      if (isPair && this.#moves.follow(before[index], index) === after[newIndex]) this.#addSame(index, newIndex, 1);
      else this.#steps.push(step);
    }
  }

  // Finds the partner of each line and, with the rows that have one, where the rows moved. With that, a formula is the
  // same if its references only followed them.
  #pairRows(keys) {
    const changes = findChanges(...keys);
    const texts = [this.#before, this.#after].map((lines, side) => {
      const { numbers } = this.#sheets[side];
      return mapChanged(lines, changes, side, (line, index) => (numbers[index] > 0 ? valuesOf(line) : line));
    });
    this.#steps = [];
    this.#addSteps(changes, keys, texts);
    // Each line on its own, also the ones that are the same.
    const steps = this.#steps.flatMap((step) => {
      if (!step.count) return [step];
      return Array.from({ length: step.count }, (_, at) => [step.from + at, step.newFrom + at]);
    });
    this.#moves = new Moves(
      ...this.#sheets,
      steps.filter((step) => Array.isArray(step) && !step.includes(undefined)),
    );
    return steps;
  }

  // The keys are equal for lines that are the same, and the texts are the ones to find the line that each one became.
  #addSteps(changes, keys, texts) {
    const moved = this.#findMoved(changes, keys, texts);
    let at = 0;
    let newAt = 0;
    for (const change of changes) {
      this.#addSame(at, newAt, change.from - at);
      this.#addChange(change, moved, keys, texts);
      at = change.to;
      newAt = change.newTo;
    }
    this.#addSame(at, newAt, this.#before.length - at);
  }

  // The lines of a change next to the ones that they became, and between them the ones that moved.
  #addChange({ from, to, newFrom, newTo }, [partners, newPartners], keys, texts) {
    const mine = linesThatStay(from, to, partners);
    const theirs = linesThatStay(newFrom, newTo, newPartners);
    let next = from;
    let newNext = newFrom;
    const addMoved = (end, newEnd) => {
      for (; next < end; next++) {
        if (partners[next] !== -1) this.#addLeft(next, partners[next] < newNext);
      }
      for (; newNext < newEnd; newNext++) {
        const partner = newPartners[newNext];
        if (partner !== -1) this.#addArrived(newNext, partner, partner >= next, keys);
      }
    };
    const pairs = pairLines(
      mine.map((index) => texts[0][index]),
      theirs.map((index) => texts[1][index]),
    );
    for (const pair of pairs) {
      const index = mine[pair[0]];
      const newIndex = theirs[pair[1]];
      addMoved(index ?? next, newIndex ?? newNext);
      this.#steps.push([index, newIndex]);
      if (index !== undefined) next = index + 1;
      if (newIndex !== undefined) newNext = newIndex + 1;
    }
    addMoved(to, newTo);
  }

  #findMoved(changes, keys, texts) {
    const plainKeys = keys.map((lines, side) => mapChanged(lines, changes, side, withoutNumber));
    const [isAlone, isNewAlone] = findAlone(changes, plainKeys);
    // A title belongs to what is below it.
    const canMove = (lines, isFree) => (index) => Boolean(isFree[index]) && !isTitle(lines[index]);
    return findMoved(...plainKeys, canMove(this.#before, isAlone), canMove(this.#after, isNewAlone), {
      size: 1,
      isAlike: (index, other) =>
        plainKeys[0][index] === plainKeys[1][other] || alike(texts[0][index], texts[1][other]) >= LEAST_ALIKE,
      isEnough(index, count) {
        let words = 0;
        for (let at = index; at < index + count; at++) words += wordsIn(texts[0][at]);
        return words >= LEAST_MOVED;
      },
    });
  }

  #addLeft(index, isUp) {
    const last = this.#steps.at(-1);
    if (last?.left && last.isUp === isUp) last.left.push(index);
    else this.#steps.push({ left: [index], isUp });
  }

  #addArrived(newIndex, index, isUp, keys) {
    const line = keys[0][index];
    const newLine = keys[1][newIndex];
    // It moved, and somebody also changed it.
    if (withoutNumber(line) !== withoutNumber(newLine)) {
      this.#steps.push([index, newIndex]);
      return;
    }
    const pieces = line === newLine ? undefined : markWords(line, newLine)[1];
    this.#steps.push({ arrived: newIndex, isUp, pieces });
  }

  #addSame(from, newFrom, count) {
    if (count === 0) return;
    const last = this.#steps.at(-1);
    const isNext = last?.count && last.from + last.count === from && last.newFrom + last.count === newFrom;
    if (isNext) last.count += count;
    else this.#steps.push({ from, newFrom, count });
  }

  // How many lines changed, are new or are gone, and in which sections.
  summary() {
    const summary = this.#count((line, newLine) => line || newLine);
    // Empty lines only count if there is nothing else.
    return summary.sections.length > 0 ? summary : this.#count(() => true);
  }

  #count(isCounted) {
    const counts = { changed: 0, added: 0, removed: 0, moved: 0 };
    const sections = new Map();
    const titles = titlesOf(this.#before, this.#titles[0]);
    const newTitles = titlesOf(this.#after, this.#titles[1]);
    for (const [index, newIndex, isMoved] of this.#changedLines()) {
      const line = this.#before[index];
      const newLine = this.#after[newIndex];
      if (!isCounted(line, newLine)) continue;
      counts[isMoved ? "moved" : kindOf(line, newLine)]++;
      const title = newLine === undefined ? titles(index) : newTitles(newIndex);
      sections.set(title, (sections.get(title) ?? 0) + 1);
    }
    return { ...counts, sections: [...sections] };
  }

  *#changedLines() {
    for (const step of this.#steps) {
      if (step.old) {
        const now = step.now.filter(({ pieces }) => pieces);
        for (let at = 0; at < Math.max(step.old.length, now.length); at++) yield [step.old[at]?.index, now[at]?.index];
      } else if (step.arrived !== undefined) yield [undefined, step.arrived, true];
      else if (Array.isArray(step)) yield step;
    }
  }

  // The next rows, at least this many if there are.
  next(count) {
    return take(this.#rows, count);
  }

  // The rows from the start, without a change in what comes next.
  first(count) {
    return take(this.#makeRows(), count);
  }

  // Lines of the new file.
  equalRows(from, count) {
    return this.#after.slice(from, from + count).map((_, index) => this.#sameRow(from + index));
  }

  *#makeRows() {
    if (this.#steps.length === 1 && this.#steps[0].count) return;
    for (const [at, step] of this.#steps.entries()) {
      if (step.count) yield* this.#equalRowsOf(step, at);
      else if (step.left) yield this.#leftRow(step);
      else if (step.arrived !== undefined) yield* this.#arrivedRows(step, at);
      else if (step.old) yield* this.#flowRows(step);
      else yield* this.#changedRows(...step);
    }
  }

  // The lines that are the same, with only the ones next to a change.
  *#equalRowsOf({ newFrom, count }, at) {
    const end = newFrom + count;
    const isLast = at === this.#steps.length - 1;
    let from = Math.min(end, newFrom + (at === 0 ? 0 : CONTEXT));
    let to = Math.max(from, end - (isLast ? 0 : CONTEXT));
    // Another section says nothing about this change.
    for (let index = newFrom; index < from; index++) {
      if (this.#startsSection(index)) from = index;
    }
    for (let index = to; index < end; index++) {
      if (this.#startsSection(index)) to = index;
    }
    for (let index = newFrom; index < from; index++) yield this.#sameRow(index);
    yield* this.#makeGap(from, to, Math.min(end, this.#after.length - 1));
    for (let index = to; index < end; index++) yield this.#sameRow(index);
  }

  #leftRow({ left, isUp }) {
    const first = left.find((index) => this.#before[index]) ?? left[0];
    const cut = this.#cut(0, first, [[this.#before[first], false]]);
    return { kind: "left", isUp, count: left.length, number: this.#numberOf(0, first), ...cut };
  }

  // The first one of several goes after a row that says it for all of them.
  *#arrivedRows({ arrived, isUp, pieces }, at) {
    const isNext = (other) => other?.arrived !== undefined && other.isUp === isUp;
    if (!isNext(this.#steps[at - 1])) {
      let end = at;
      while (isNext(this.#steps[end])) end++;
      yield { kind: "arrived", isUp, count: end - at };
    }
    const cut = this.#cut(1, arrived, pieces ?? [[this.#after[arrived], false]]);
    yield { kind: "moved", number: this.#numberOf(1, arrived), ...cut };
  }

  *#flowRows({ old, now }) {
    for (const { index, pieces } of old) yield { kind: "removed", ...this.#cut(0, index, pieces) };
    for (const { index, pieces } of now) {
      if (!pieces) yield this.#sameRow(index);
      else yield { kind: isTitle(this.#after[index]) ? "title" : "added", ...this.#cut(1, index, pieces) };
    }
  }

  // If here is the title of a section, or the empty line before it. The pages of a PDF are not sections, because the
  // text goes on in the next one.
  #startsSection(index) {
    const line = this.#after[index] || this.#after[index + 1];
    return line !== undefined && isTitle(line) && line !== "== Page";
  }

  // The lines that are equal, and the title of the section where the next ones are, or their heading in a document.
  // Until the end there are lines that are also equal, and the page shows them.
  *#makeGap(from, to, end) {
    const findUp = (isWanted, start, last) => {
      let index = start;
      while (index >= last && !isWanted(this.#after[index])) index--;
      return index;
    };
    if (to - from < SHORTEST_GAP && findUp(isTitle, to - 1, from) < from) {
      for (let at = from; at < to; at++) yield this.#sameRow(at);
      return;
    }
    yield { kind: "gap", from, count: to - from };
    if (to === this.#after.length) return;
    const isHeading = (line) => isTitle(line) || (this.#isDocument[1] && /^#{1,6} /.test(line));
    const heading = findUp(isHeading, end, from);
    if (heading >= from && heading < to) yield { ...this.#sameRow(heading), isRepeated: true };
  }

  *#changedRows(index, newIndex) {
    const line = this.#before[index];
    const newLine = this.#after[newIndex];
    const isPair = line !== undefined && newLine !== undefined;
    const [old, now] = isPair ? this.#mark(index, newIndex) : [[[line, false]], [[newLine, false]]];
    if (line !== undefined) yield { kind: "removed", number: this.#numberOf(0, index), ...this.#cut(0, index, old) };
    if (newLine !== undefined)
      yield { kind: "added", number: this.#numberOf(1, newIndex), ...this.#cut(1, newIndex, now) };
  }

  #mark(index, newIndex) {
    const line = this.#before[index];
    const newLine = this.#after[newIndex];
    if (!this.#sheets) return markWords(line, newLine);
    const followed = this.#moves.follow(line, index);
    const isRow = this.#sheets[0].numbers[index] !== 0 && this.#sheets[1].numbers[newIndex] !== 0;
    if (!isRow) return markWords(line, newLine, followed);
    return markCells(cellsOf(line), cellsOf(newLine), cellsOf(followed));
  }

  get hasNumbers() {
    return Boolean(this.#sheets);
  }

  // The number of a row of a spreadsheet, if it is one.
  #numberOf = (side, index) => this.#sheets?.[side].numbers[index] || undefined;

  // The pieces of a line in the language of the page, without the sign of a heading or a list, which goes apart.
  #cut(side, index, all) {
    const phrase = this.#phrases[side]?.get(index);
    if (phrase) {
      const pieces = translatePieces(phrase, all, this.#translations);
      return { ...cutPieces(pieces), isTracked: this.#isDocument[side] };
    }
    if (!this.#isDocument[side]) return cutPieces(all);
    const line = all.map(([text]) => text).join("");
    const [sign, spaces, heading] = MARK.exec(line) ?? [""];
    let left = sign.length;
    let isChanged = false;
    const pieces = [];
    for (const [text, isNew] of all) {
      if (left > 0 && isNew) isChanged = true;
      if (text.length > left) pieces.push([text.slice(left), isNew]);
      left = Math.max(0, left - text.length);
    }
    const mark = sign ? { heading: heading?.length, depth: spaces.length / 2, isChanged } : undefined;
    return { ...cutPieces(pieces), isTracked: true, mark };
  }

  #sameRow(index) {
    const line = this.#titles[1].get(index) ?? this.#after[index];
    const kind = isTitle(line) ? "title" : "same";
    return { kind, number: this.#numberOf(1, index), ...this.#cut(1, index, [[line, false]]) };
  }
}

// The lines of one side, with map(line, index) for the ones that changed. In a large file that is much less work than all
// of them.
function mapChanged(lines, changes, side, map) {
  const mapped = [...lines];
  const [start, end] = side === 0 ? ["from", "to"] : ["newFrom", "newTo"];
  for (const change of changes) {
    for (let index = change[start]; index < change[end]; index++) mapped[index] = map(lines[index], index);
  }
  return mapped;
}

// Which lines have no partner, on both sides. The keys are without numbers, so that a line that only has another one,
// because there is a new clause before it, does not count as moved.
function findAlone(changes, [keys, newKeys]) {
  const isAlone = new Uint8Array(keys.length);
  const isNewAlone = new Uint8Array(newKeys.length);
  for (const { from, to, newFrom, newTo } of changes) {
    for (const inner of findChanges(keys.slice(from, to), newKeys.slice(newFrom, newTo))) {
      isAlone.fill(1, from + inner.from, from + inner.to);
      isNewAlone.fill(1, newFrom + inner.newFrom, newFrom + inner.newTo);
    }
  }
  return [isAlone, isNewAlone];
}

// The lines between two that did not move.
function linesThatStay(from, to, partners) {
  const lines = [];
  for (let index = from; index < to; index++) {
    if (partners[index] === -1) lines.push(index);
  }
  return lines;
}

// What happened to a line, by the old and the new one.
function kindOf(line, newLine) {
  if (line === undefined) return "added";
  return newLine === undefined ? "removed" : "changed";
}

// The same as markWords for the cells of two rows, so that a new column is not a change in the cells after it.
function markCells(before, after, followed) {
  const marked = [[], []];
  // Without a word in common, all of the cell is marked.
  const add = (side, [column, text], pieces = [[text, true]]) => marked[side].push([column, false], ...pieces);
  let at = 0;
  let newAt = 0;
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
    at = to;
    newAt = newTo;
  }
  addSame(before.length);
  return marked;
}

function take(iterator, count) {
  const rows = [];
  while (rows.length < count) {
    const { value, done } = iterator.next();
    if (done) return { rows, isLast: true };
    rows.push(value);
  }
  return { rows, isLast: false };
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

// "== Page" and "== Slide: Plans" as "== Page 3" and "== Slide 3: Plans". The command line does not say the number,
// because then one new page would change all the ones after it.
function numberTitles(lines) {
  const titles = new Map();
  for (const [index, line] of lines.entries()) {
    if (/^== (Page$|Slide(:|$))/.test(line)) titles.set(index, line.replace(/^== \w+/, `$& ${titles.size + 1}`));
  }
  return titles;
}

// Returns a function that gives the title of the section of each line, for lines in order.
function titlesOf(lines, titles) {
  let at = -1;
  let title = "";
  return (index) => {
    while (at < index) {
      at++;
      if (isTitle(lines[at])) title = titles.get(at) ?? lines[at];
    }
    return title;
  };
}

// Several pictures can have the same name, and the ones that are equal in both files did not change.
function compareParts(before, after) {
  const old = new Map();
  for (const [name] of notIn(after, before)) old.set(name, (old.get(name) ?? 0) + 1);
  const parts = [];
  for (const [name] of notIn(before, after)) {
    const left = old.get(name) ?? 0;
    old.set(name, left - 1);
    parts.push({ name, kind: left > 0 ? "changed" : "added" });
  }
  for (const [name, left] of old) {
    for (let count = left; count > 0; count--) parts.push({ name, kind: "removed" });
  }
  return parts;
}

// The parts of the second list that are not in the first one.
function notIn(others, parts) {
  const keyOf = ([name, content]) => `${name} ${content}`;
  const counts = new Map();
  for (const part of others) counts.set(keyOf(part), (counts.get(keyOf(part)) ?? 0) + 1);
  return parts.filter((part) => {
    const left = counts.get(keyOf(part)) ?? 0;
    counts.set(keyOf(part), left - 1);
    return left <= 0;
  });
}
