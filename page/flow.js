// Compares texts whose lines end wherever the page was full, as in a PDF. There one new word moves the words of all the
// lines below it, so this compares the words, and then shows the lines where one of them changed.
import { findChanges } from "./diff.js";
import { leaveOut } from "./edges.js";
import { findMoved } from "./moved.js";
import { isWord, readBoth } from "./words.js";

// A text of this many words that is in another place counts as moved, if at least the first number of them are together
// only once in what was removed and in what is new.
const MOVED = { size: 5, least: 8 };
// Between two changes, fewer equal words than this for each word that changed are only a coincidence, such as "of the".
const LEAST_EQUAL = 1 / 8;
// How many words a change can move to start in a better place.
const MOST_WORDS = 50;

// Returns the steps of a Comparison: { newFrom, count } for lines of the new text that are the same, and { old, now }
// for the ones that changed, each one as { index, pieces }, without pieces if it only is between two that changed. If
// the files are not of the same kind, isMixed is true and only their text counts.
export function compareFlow(before, after, isMixed) {
  const words = readBoth([before, after], leaveOut(before, after), isMixed);
  const [mine, theirs] = words;
  const texts = words.map((all) => all.map(({ text }) => text));
  const changes = withoutCoincidences(findChanges(...texts), texts);
  for (const [at, change] of changes.entries()) slide(change, changes[at - 1], changes[at + 1], mine, theirs);
  const moved = findMoved(...texts, ...changedWords(changes, texts), {
    size: MOVED.size,
    isAlike: (index, other) => texts[0][index] === texts[1][other],
    isEnough: (_, count) => count >= MOVED.least,
  });
  const marks = [
    marksOf(mine, changes, "from", "to", moved[0]),
    marksOf(theirs, changes, "newFrom", "newTo", moved[1]),
  ];
  const steps = new Steps([before, after], marks);
  for (const group of groupLines(changes, mine, theirs, marks)) steps.addGroup(group);
  return steps.finish();
}

// For each text, a function that says if a word is in a change.
function changedWords(changes, texts) {
  const old = new Uint8Array(texts[0].length);
  const now = new Uint8Array(texts[1].length);
  for (const { from, to, newFrom, newTo } of changes) {
    old.fill(1, from, to);
    now.fill(1, newFrom, newTo);
  }
  return [(index) => old[index] === 1, (index) => now[index] === 1];
}

class Steps {
  #steps = [];
  #before;
  #after;
  #marks;
  #newMarks;
  // How many lines of the new text are already in a step.
  #shown = 0;
  // The lines that changed and are not in a step yet.
  #old = [];
  #now = [];

  constructor([before, after], [marks, newMarks]) {
    this.#before = before;
    this.#after = after;
    this.#marks = marks;
    this.#newMarks = newMarks;
  }

  // The lines of a change, as in groupLines.
  addGroup({ old, now, at }) {
    this.#addSame(now[0] ?? at);
    for (const index of old) this.#addOld(index);
    if (now.length > 0) {
      const changed = new Set(now);
      for (let index = now[0]; index <= now.at(-1); index++) this.#addNow(index, changed.has(index));
      this.#shown = now.at(-1) + 1;
    }
    this.#close();
  }

  finish() {
    this.#addSame(this.#after.length);
    return this.#steps;
  }

  #addSame(to) {
    if (to > this.#shown) {
      this.#steps.push({ newFrom: this.#shown, count: to - this.#shown });
      this.#shown = to;
    }
  }

  #addOld(index) {
    const mark = this.#marks.get(index);
    if (!mark?.isMoved) {
      this.#old.push({ index, pieces: cut(this.#before[index], mark) });
      return;
    }
    const last = this.#steps.at(-1);
    if (last?.left && last.isUp === mark.isUp) last.left.push(index);
    else {
      this.#close();
      this.#steps.push({ left: [index], isUp: mark.isUp });
    }
  }

  #addNow(index, isChanged) {
    const mark = this.#newMarks.get(index);
    const text = this.#after[index];
    if (!mark?.isMoved) {
      this.#now.push({ index, pieces: isChanged ? cut(text, mark) : undefined });
      return;
    }
    this.#close();
    const pieces = mark.unmoved.length > 0 ? cut(text, { ranges: mark.unmoved }) : undefined;
    this.#steps.push({ arrived: index, isUp: mark.isUp, pieces });
  }

  #close() {
    if (this.#old.length + this.#now.length === 0) return;
    this.#steps.push({ old: this.#old, now: this.#now });
    this.#old = [];
    this.#now = [];
  }
}

const countWords = (texts, from, to) => texts.slice(from, to).filter(isWord).length;

// Joins the changes with almost nothing between them.
function withoutCoincidences(changes, [mine, theirs]) {
  const joined = [];
  for (const change of changes) {
    const last = joined.at(-1);
    const size = countWords(mine, change.from, change.to) + countWords(theirs, change.newFrom, change.newTo);
    // It can take in several, because the last one grows each time.
    if (last && countWords(mine, last.to, change.from) < Math.min(last.size, size) * LEAST_EQUAL) {
      Object.assign(last, { to: change.to, newTo: change.newTo, size: last.size + size });
    } else joined.push({ ...change, size });
  }
  return joined;
}

// A text that is new could often start at several words and be the same. It is easier to read from the start of a line
// or of a sentence.
function slide(change, last, next, mine, theirs) {
  const isNew = change.from === change.to;
  if (!isNew && change.newFrom !== change.newTo) return;
  const [words, from, to] = isNew ? [theirs, "newFrom", "newTo"] : [mine, "from", "to"];
  const start = change[from];
  const end = change[to];
  const above = Math.min(start - (last ? last[to] : 0), MOST_WORDS);
  const below = Math.min((next ? next[from] : words.length) - end, MOST_WORDS);
  let best = scoreOf(words, start);
  let move = 0;
  const check = (offset) => {
    const score = scoreOf(words, start + offset);
    if (score <= best) return;
    best = score;
    move = offset;
  };
  for (let up = 1; up <= above && words[start - up].text === words[end - up].text; up++) check(-up);
  for (let down = 1; down <= below && words[start + down - 1].text === words[end + down - 1].text; down++) {
    if (start + down < words.length) check(down);
  }
  for (const name of ["from", "to", "newFrom", "newTo"]) change[name] += move;
}

// How good a word is to start a change.
function scoreOf(words, at) {
  if (at === 0) return 3;
  const last = words[at - 1];
  const startsLine = last.places.at(-1)[0] < words[at].places[0][0];
  const startsSentence = /^[.!?:;]$/.test(last.text);
  return (startsLine ? 2 : 0) + (startsSentence ? 1 : 0);
}

const isNumber = (text) => /^(\d+(\.\d+)*|[.)])$/.test(text);

// For each line where something changed: the parts that did, if that is all of it, and if it moved. `from` and `to` are
// the names of the places of a change in this text, and `partners` has where each word went or came from, or -1.
function marksOf(words, changes, from, to, partners) {
  const marks = new Map();
  for (const change of changes) {
    for (let at = change[from]; at < change[to]; at++) {
      for (const [line, start, end] of words[at].places) {
        if (!marks.has(line)) marks.set(line, { ranges: [], change, isWhole: true, isMoved: true, unmoved: [] });
        const mark = marks.get(line);
        // Words that changed one after another are one piece.
        if (mark.change === change && mark.ranges.length > 0) mark.ranges.at(-1)[1] = end;
        else mark.ranges.push([start, end]);
        mark.change = change;
        if (partners[at] === -1) mark.unmoved.push([start, end]);
        else mark.isUp = from === "from" ? partners[at] < change.newFrom : partners[at] >= change.to;
      }
    }
  }
  checkWords(words, changes, from, to, partners, marks);
  for (const mark of marks.values()) mark.isMoved &&= mark.isUp !== undefined;
  return marks;
}

// Takes `isWhole` and `isMoved` away from the marks of the lines that have a word that did not change or move. A line
// that moved can have another number in front of it, such as the one of a clause.
function checkWords(words, changes, from, to, partners, marks) {
  let at = 0;
  // How many words of each line were already checked.
  const seen = new Map();
  for (const [index, { text, places }] of words.entries()) {
    while (at < changes.length && changes[at][to] <= index) at++;
    const isChanged = at < changes.length && changes[at][from] <= index;
    for (const [line] of places) {
      const mark = marks.get(line);
      if (!mark) continue;
      const position = seen.get(line) ?? 0;
      seen.set(line, position + 1);
      if (!isChanged) mark.isWhole = false;
      const isItsNumber = position < 2 && isNumber(text);
      if (partners[index] === -1 && !isItsNumber) mark.isMoved = false;
    }
  }
}

const firstLineOf = (words, at) => words[at]?.places[0][0];
const lastLineOf = (words, at) => words[at]?.places.at(-1)[0];
const linesOf = (words, from, to) => {
  const places = words.slice(from, to).flatMap((word) => word.places);
  return [...new Set(places.map(([line]) => line))];
};

// Which lines to show together for each change: { old, now, at }, with the line of the new text where it goes.
function groupLines(changes, mine, theirs, [marks, newMarks]) {
  const groups = [];
  for (const { from, to, newFrom, newTo } of changes) {
    const old = linesOf(mine, from, to);
    const now = linesOf(theirs, newFrom, newTo);
    const isWhole = old.every((line) => marks.get(line).isWhole) && now.every((line) => newMarks.get(line).isWhole);
    // Next to a part of a line goes the line that it was, or that it became.
    if (!isWhole && old.length === 0) old.push(lineOfOther(theirs, newFrom, mine, from - 1, to));
    if (!isWhole && now.length === 0) now.push(lineOfOther(mine, from, theirs, newFrom - 1, newTo));
    const at = newFrom === 0 ? 0 : lastLineOf(theirs, newFrom - 1) + 1;
    const last = groups.at(-1);
    const start = now.length > 0 ? now[0] : at;
    if (last && (last.old.at(-1) >= old[0] || (last.now.at(-1) ?? last.at - 1) >= start)) {
      last.old = [...new Set([...last.old, ...old])];
      last.now = [...new Set([...last.now, ...now])];
    } else groups.push({ old, now, at });
  }
  return groups;
}

// The line of the other text that has the word before the change, or the one after it if the change starts a line.
function lineOfOther(words, at, others, before, after) {
  const isInside = at > 0 && lastLineOf(words, at - 1) === firstLineOf(words, at);
  return isInside ? lastLineOf(others, before) : firstLineOf(others, after);
}

function cut(text, mark) {
  // If all of it changed, marks would only be noise.
  if (!mark || mark.isWhole) return [[text, false]];
  const pieces = [];
  let at = 0;
  for (const [start, end] of mark.ranges) {
    pieces.push([text.slice(at, start), false], [text.slice(start, end), true]);
    at = end;
  }
  pieces.push([text.slice(at), false]);
  return pieces.filter(([piece]) => piece);
}
