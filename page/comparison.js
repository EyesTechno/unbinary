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

// The sections where every line is the checksum of something, for those formats where the page tells them in its own way.
const CHECKSUMS = { default: "== Parts", pdf: "== Pages", zip: undefined };
// How many equal lines there are around a change.
const CONTEXT = 3;
// The formats where the headings start with "# " and the items of a list with "- ", and where a change that somebody
// tracked is {+new+} or [-old-].
const DOCUMENTS = new Set(["word", "word-old", "rtf", "opendocument-text", "epub"]);
const MARK = /^( *)(?:(#{1,6})|-) /;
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

// Reads a file with the same code as the command line. Returns { id, lines, parts, phrases }, or { problem } with the reason.
// `phrases` has the lines that are in the words of unbinary and not only of the file, by their number.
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
      for (const line of format.lines(file)) {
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
  // If each one is a document with headings and lists.
  #isDocument;
  // The number of each page or slide, by the line of its title.
  #titles;
  #phrases;
  #translations;
  // All the lines of the two files in the order of the result: { from, newFrom, count } for lines that are the same, and
  // [index, new index] for a line that changed. One of them is undefined if the line is new or was removed. For lines that
  // moved, { left, isUp } has them where they were and { arrived, from, isUp } has each one where it is now. If one of the
  // files is a PDF, { old, now } has the lines that changed, as compareFlow gives them.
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
    if (before.id === "pdf" || after.id === "pdf") this.#steps = compareFlow(before.lines, after.lines, before.id !== after.id);
    else if (SHEETS.has(before.id) && SHEETS.has(after.id)) this.#compareSheets();
    else this.#compareLines();
    this.parts = compareParts(before.parts, after.parts);
    this.looks = before.id === "pdf" && after.id === "pdf" ? this.#findLooks() : [];
    this.tracked = [before.lines, after.lines].map((lines, side) => this.#isDocument[side] && lines.some((line) => /\{\+.*\+\}|\[-.*-\]/.test(line)));
    this.#rows = this.#makeRows();
  }

  // The pages of a PDF that are drawn in another way and have the same text.
  #findLooks() {
    const pagesOf = (lines) => lines.join("\n").split(/^== Page$/m).slice(1);
    const [pages, newPages] = [pagesOf(this.#before), pagesOf(this.#after)];
    return this.parts.filter(({ name, kind }) => kind === "changed" && pages[name - 1]?.trim() === newPages[name - 1]?.trim()).map(({ name }) => name);
  }

  #compareLines() {
    const [before, after] = [this.#before, this.#after];
    this.#addSteps(findChanges(before, after), [before, after], [before, after]);
  }

  #compareSheets() {
    const [before, after] = [this.#before, this.#after];
    this.#sheets = [readSheets(before), readSheets(after)];
    const keys = [before, after].map((lines, side) => sheetKeys(lines, this.#sheets[side]));
    let steps = this.#pairRows(keys);
    // Now the lines about places, such as [format A1:B9] bold, can also find their partner, if the rows took them along.
    const followed = keys[0].map((key, index) => (this.#sheets[0].numbers[index] > 0 ? key : this.#moves.follow(before[index], index)));
    if (followed.some((key, index) => key !== keys[0][index])) steps = this.#pairRows([followed, keys[1]]);
    this.#steps = [];
    for (const step of steps) {
      const [index, newIndex] = Array.isArray(step) ? step : [];
      if (index !== undefined && newIndex !== undefined && this.#moves.follow(before[index], index) === after[newIndex]) this.#addSame(index, newIndex, 1);
      else this.#steps.push(step);
    }
  }

  // Finds the partner of each line and, with the rows that have one, where the rows moved. With that, a formula is the same
  // if its references only followed them.
  #pairRows(keys) {
    const [before, after] = [this.#before, this.#after];
    this.#steps = [];
    this.#addSteps(findChanges(...keys), keys, [before, after].map((lines, side) => lines.map((line, index) => (this.#sheets[side].numbers[index] > 0 ? valuesOf(line) : line))));
    const steps = this.#steps.flatMap((step) => (!step.count ? [step] : Array.from({ length: step.count }, (_, at) => [step.from + at, step.newFrom + at])));
    this.#moves = new Moves(...this.#sheets, steps.filter((step) => Array.isArray(step) && !step.includes(undefined)));
    return steps;
  }

  // The keys are equal for lines that are the same, and the texts are the ones to find the line that each one became.
  #addSteps(changes, keys, texts) {
    const [partners, newPartners] = this.#findMoved(changes, keys, texts);
    let [at, newAt] = [0, 0];
    for (const { from, to, newFrom, newTo } of changes) {
      this.#addSame(at, newAt, from - at);
      const rest = (start, end, moved) => Array.from({ length: end - start }, (_, index) => start + index).filter((index) => moved[index] === -1);
      const [mine, theirs] = [rest(from, to, partners), rest(newFrom, newTo, newPartners)];
      const pairs = pairLines(mine.map((index) => texts[0][index]), theirs.map((index) => texts[1][index]));
      // The lines that moved go between the others.
      let [next, newNext] = [from, newFrom];
      const addMoved = (end, newEnd) => {
        for (; next < end; next++) if (partners[next] !== -1) this.#addLeft(next, partners[next] < newNext);
        for (; newNext < newEnd; newNext++) if (newPartners[newNext] !== -1) this.#addArrived(newNext, newPartners[newNext], newPartners[newNext] >= next, keys);
      };
      for (const [index, newIndex] of pairs) {
        const pair = [mine[index], theirs[newIndex]];
        addMoved(pair[0] ?? next, pair[1] ?? newNext);
        this.#steps.push(pair);
        if (pair[0] !== undefined) next = pair[0] + 1;
        if (pair[1] !== undefined) newNext = pair[1] + 1;
      }
      addMoved(to, newTo);
      [at, newAt] = [to, newTo];
    }
    this.#addSame(at, newAt, this.#before.length - at);
  }

  #findMoved(changes, keys, texts) {
    const [isAlone, isNewAlone] = [new Uint8Array(keys[0].length), new Uint8Array(keys[1].length)];
    for (const { from, to, newFrom, newTo } of changes) {
      isAlone.fill(1, from, to);
      isNewAlone.fill(1, newFrom, newTo);
    }
    // A title belongs to what is below it.
    const canMove = (lines, isFree) => (index) => Boolean(isFree[index]) && !isTitle(lines[index]);
    return findMoved(...keys, canMove(this.#before, isAlone), canMove(this.#after, isNewAlone), {
      size: 1,
      isAlike: (index, other) => withoutNumber(keys[0][index]) === withoutNumber(keys[1][other]) || alike(texts[0][index], texts[1][other]) >= LEAST_ALIKE,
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
    const [line, newLine] = [keys[0][index], keys[1][newIndex]];
    // It moved, and somebody also changed it.
    if (withoutNumber(line) !== withoutNumber(newLine)) this.#steps.push([index, newIndex]);
    else this.#steps.push({ arrived: newIndex, isUp, pieces: line === newLine ? undefined : markWords(line, newLine)[1] });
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
      const counts = { changed: 0, added: 0, removed: 0, moved: 0 };
      const sections = new Map();
      const [titles, newTitles] = [titlesOf(this.#before, this.#titles[0]), titlesOf(this.#after, this.#titles[1])];
      for (const [index, newIndex, isMoved] of this.#changedLines()) {
        const [line, newLine] = [this.#before[index], this.#after[newIndex]];
        if (!isCounted(line, newLine)) continue;
        counts[isMoved ? "moved" : line === undefined ? "added" : newLine === undefined ? "removed" : "changed"]++;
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
    const last = this.#steps.length - 1;
    if (last === 0 && this.#steps[0].count) return;
    for (const [at, step] of this.#steps.entries()) {
      if (!step.count) {
        if (step.left) {
          const first = step.left.find((index) => this.#before[index]) ?? step.left[0];
          yield { kind: "left", isUp: step.isUp, count: step.left.length, number: this.#numberOf(0, first), ...this.#cut(0, first, [[this.#before[first], false]]) };
        } else if (step.arrived !== undefined) {
          const isNext = (other) => other?.arrived !== undefined && other.isUp === step.isUp;
          if (!isNext(this.#steps[at - 1])) {
            let end = at;
            while (isNext(this.#steps[end])) end++;
            yield { kind: "arrived", isUp: step.isUp, count: end - at };
          }
          yield { kind: "moved", number: this.#numberOf(1, step.arrived), ...this.#cut(1, step.arrived, step.pieces ?? [[this.#after[step.arrived], false]]) };
        } else if (step.old) {
          for (const { index, pieces } of step.old) yield { kind: "removed", ...this.#cut(0, index, pieces) };
          for (const { index, pieces } of step.now) yield pieces ? { kind: isTitle(this.#after[index]) ? "title" : "added", ...this.#cut(1, index, pieces) } : this.#sameRow(index);
        } else yield* this.#changedRows(...step);
        continue;
      }
      const end = step.newFrom + step.count;
      let from = Math.min(end, step.newFrom + (at === 0 ? 0 : CONTEXT));
      let to = Math.max(from, end - (at === last ? 0 : CONTEXT));
      // Another section says nothing about this change.
      for (let index = step.newFrom; index < from; index++) if (this.#startsSection(index)) from = index;
      for (let index = to; index < end; index++) if (this.#startsSection(index)) to = index;
      for (let index = step.newFrom; index < from; index++) yield this.#sameRow(index);
      yield* this.#makeGap(from, to, Math.min(end, this.#after.length - 1));
      for (let index = to; index < end; index++) yield this.#sameRow(index);
    }
  }

  // If here is the title of a section, or the empty line before it. The pages of a PDF are not sections, because the text
  // goes on in the next one.
  #startsSection(index) {
    const line = this.#after[index] || this.#after[index + 1];
    return line !== undefined && isTitle(line) && line !== "== Page";
  }

  // The lines that are equal, and the title of the section where the next ones are, or their heading in a document. Until
  // the end there are lines that are also equal, and the page shows them.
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
    const [line, newLine] = [this.#before[index], this.#after[newIndex]];
    const [old, now] = line === undefined || newLine === undefined ? [[[line, false]], [[newLine, false]]] : this.#mark(index, newIndex);
    if (line !== undefined) yield { kind: "removed", number: this.#numberOf(0, index), ...this.#cut(0, index, old) };
    if (newLine !== undefined) yield { kind: "added", number: this.#numberOf(1, newIndex), ...this.#cut(1, newIndex, now) };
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

  // The pieces of a line in the language of the page, without the sign of a heading or a list, which goes apart.
  #cut(side, index, all) {
    const phrase = this.#phrases[side]?.get(index);
    if (phrase) return { ...cutPieces(translatePieces(phrase, all, this.#translations)), isTracked: this.#isDocument[side] };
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
    return { ...cutPieces(pieces), isTracked: true, mark: sign ? { heading: heading?.length, depth: spaces.length / 2, isChanged } : undefined };
  }

  #sameRow(index) {
    const line = this.#titles[1].get(index) ?? this.#after[index];
    return { kind: isTitle(line) ? "title" : "same", number: this.#numberOf(1, index), ...this.#cut(1, index, [[line, false]]) };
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
