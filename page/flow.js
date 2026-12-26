// Compares texts whose lines end wherever the page was full, as in a PDF. There one new word moves the words of all the
// lines below it, so this compares the words, and then shows the lines where one of them changed.
import { findChanges, isTitle } from "./diff.js";
import { findMoved } from "./moved.js";

const WORDS = /(?:[.·_…-] ?){4,}|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]|[\p{L}\p{M}\p{N}]+(?:['’.,:/@_-][\p{L}\p{M}\p{N}]+)*|\S/gu;
// The signs of a heading or of a list at the start of a line, which are not the same in a PDF and in a Word file.
const MARK = /^\s*(?:#{1,6} |[-•◦▪‣] )?/;
const DESCRIPTIONS = /^== (Styles|Properties|Bookmarks|Attachments|Normal format|Formats( of the .*)?)$/;
const HYPHEN = /^[-\u2010\u00ad]$/;
const isWord = (text) => /[\p{L}\p{N}]/u.test(text);
// A text of this many words that is in another place counts as moved, if at least the first number of them are together
// only once in what was removed and in what is new.
const MOVED = { size: 5, least: 8 };
// Between two changes, fewer equal words than this for each word that changed are only a coincidence, such as "of the".
const LEAST_EQUAL = 1 / 8;

// The words of the lines: { text, places }, with the places of each one as [line, start, end]. A word that was cut at the
// end of a line has two. The titles of pages are not part of the text.
function readWords(lines, isLeftOut, isMixed) {
  const words = [];
  let isDescription = false;
  for (const [line, text] of lines.entries()) {
    if (isTitle(text)) isDescription = isMixed && DESCRIPTIONS.test(text);
    if (text === "== Page" || isDescription || isLeftOut(line)) continue;
    if (isTitle(text)) {
      words.push({ text, places: [[line, 0, text.length]] });
      continue;
    }
    const start = isMixed ? MARK.exec(text)[0].length : 0;
    for (const { 0: word, index } of text.matchAll(WORDS)) {
      if (index < start || (isMixed && word === "|")) continue;
      const shown = word.trimEnd();
      words.push({ text: shown.length > 3 && !isWord(shown) ? "…" : shown, places: [[line, index, index + shown.length]] });
    }
  }
  return words;
}

// How many lines at the top and at the bottom of a page can be there on every page.
const EDGE = 3;
const NUMBER = /\d+/g;

// The lines that are at the edge of many pages, such as "Page 2 of 9". The words go around them when they move to another
// page. Returns the lines of each one by what it says, with a sign for the number of the page and for how many there are.
function readEdges(lines) {
  const pages = [];
  for (const [line, text] of lines.entries()) {
    if (text === "== Page") pages.push([]);
    else if (isTitle(text)) break;
    // After the text of a page come its pictures and links.
    else if (text.trim() && !/^[[(]/.test(text)) pages.at(-1)?.push(line);
  }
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
    let at = 0;
    const meaning = shape.replaceAll("#", () => {
      const values = found.map(({ page, numbers }) => [numbers[at], numbers[at] - page]);
      at++;
      if (values.every(([value]) => value === values[0][0])) return values[0][0] === pages.length ? "<count>" : `${values[0][0]}`;
      return values.every(([, first]) => first === values[0][1]) ? "<page>" : "<other>";
    });
    // With the number of the page, a few pages are enough, because each chapter can have its own.
    if (!meaning.includes("<other>") && (count >= pages.length / 2 || (count > 2 && meaning.includes("<page>")))) edges.set(meaning, found.map(({ line }) => line));
  }
  return edges;
}

// The pictures, links and fields that come after the text of each page.
function readExtras(lines) {
  const extras = new Map();
  for (const [line, text] of lines.entries()) if (/^\[(image|link|field|comment|note)\b/.test(text)) extras.set(text, [...(extras.get(text) ?? []), line]);
  return extras;
}

// The lines to leave out of each text, because they do not move with the words: the ones at the edges that say the same
// in both, and the links and others that both have. If an edge changed, only the first page shows it.
function leaveOut(before, after) {
  const [edges, newEdges] = [readEdges(before), readEdges(after)];
  const [extras, newExtras] = [readExtras(before), readExtras(after)];
  return [
    [edges, newEdges, extras, newExtras],
    [newEdges, edges, newExtras, extras],
  ].map(([mine, theirs, own, others]) => {
    const left = new Set([...mine].flatMap(([meaning, lines]) => (theirs.has(meaning) ? lines : lines.slice(1))));
    for (const [text, found] of own) if (others.get(text)?.length === found.length) for (const line of found) left.add(line);
    return (line) => left.has(line);
  });
}

// Joins the words that were cut with a hyphen. If one of the two texts has the word with a hyphen in the middle of a line,
// the hyphen is part of it.
function joinCutWords(words, known) {
  const joined = [];
  for (let at = 0; at < words.length; at++) {
    const [word, hyphen, rest] = words.slice(at, at + 3);
    const [line, , end] = word.places[0];
    const isCut =
      rest && HYPHEN.test(hyphen.text) && isWord(word.text) && /^\p{Ll}/u.test(rest.text) && hyphen.places[0][0] === line && hyphen.places[0][1] === end && rest.places[0][0] > line;
    if (!isCut) {
      joined.push(word);
      continue;
    }
    const whole = `${word.text}-${rest.text}`;
    joined.push({ text: known.has(whole) ? whole : word.text + rest.text, places: [[line, word.places[0][1], hyphen.places[0][2]], ...rest.places] });
    at += 2;
  }
  return joined;
}

// Returns the steps of a Comparison: { newFrom, count } for lines of the new text that are the same, and { old, now } for
// the ones that changed, each one as { index, pieces }, without pieces if it only is between two that changed. If the files
// are not of the same kind, isMixed is true and only their text counts.
export function compareFlow(before, after, isMixed) {
  const [isLeftOut, isNewLeftOut] = leaveOut(before, after);
  let [mine, theirs] = [readWords(before, isLeftOut, isMixed), readWords(after, isNewLeftOut, isMixed)];
  const known = new Set([...mine, ...theirs].map(({ text }) => text));
  [mine, theirs] = [joinCutWords(mine, known), joinCutWords(theirs, known)];
  const texts = [mine, theirs].map((words) => words.map(({ text }) => text));
  const changes = withoutCoincidences(findChanges(...texts), texts);
  for (const [at, change] of changes.entries()) slide(change, changes[at - 1], changes[at + 1], mine, theirs);
  const isAlone = [changes, changes].map((_, side) => {
    const alone = new Uint8Array(texts[side].length);
    for (const { from, to, newFrom, newTo } of changes) alone.fill(1, side === 0 ? from : newFrom, side === 0 ? to : newTo);
    return (index) => alone[index] === 1;
  });
  const moved = findMoved(...texts, ...isAlone, { size: MOVED.size, isAlike: (index, other) => texts[0][index] === texts[1][other], isEnough: (_, count) => count >= MOVED.least });
  const marks = [marksOf(mine, changes, "from", "to", moved[0]), marksOf(theirs, changes, "newFrom", "newTo", moved[1])];

  const steps = [];
  let shown = 0;
  const addSame = (to) => {
    if (to > shown) steps.push({ newFrom: shown, count: to - shown });
    shown = Math.max(shown, to);
  };
  for (const { old, now, at } of groupLines(changes, mine, theirs, marks)) {
    addSame(now[0] ?? at);
    const [first, last] = [now[0], now.at(-1)];
    const changed = new Set(now);
    const between = now.length > 0 ? Array.from({ length: last - first + 1 }, (_, index) => first + index) : [];
    let step = { old: [], now: [] };
    for (const index of old) {
      const mark = marks[0].get(index);
      if (!mark?.isMoved) step.old.push({ index, pieces: cut(before[index], mark) });
      else if (steps.at(-1)?.left && steps.at(-1).isUp === mark.isUp) steps.at(-1).left.push(index);
      else {
        if (step.old.length > 0) steps.push(step);
        step = { old: [], now: [] };
        steps.push({ left: [index], isUp: mark.isUp });
      }
    }
    for (const index of between) {
      const mark = marks[1].get(index);
      if (!mark?.isMoved) {
        step.now.push({ index, pieces: changed.has(index) ? cut(after[index], mark) : undefined });
        continue;
      }
      if (step.old.length + step.now.length > 0) steps.push(step);
      step = { old: [], now: [] };
      steps.push({ arrived: index, isUp: mark.isUp, pieces: mark.unmoved.length > 0 ? cut(after[index], { ranges: mark.unmoved }) : undefined });
    }
    if (step.old.length + step.now.length > 0) steps.push(step);
    if (now.length > 0) shown = last + 1;
  }
  addSame(after.length);
  return steps;
}

function withoutCoincidences(changes, [mine, theirs]) {
  const sizeOf = ({ from, to, newFrom, newTo }) => mine.slice(from, to).filter(isWord).length + theirs.slice(newFrom, newTo).filter(isWord).length;
  const joined = [];
  for (const change of changes) {
    const last = joined.at(-1);
    const size = sizeOf(change);
    // It can take in several, because the last one grows each time.
    if (last && mine.slice(last.to, change.from).filter(isWord).length < Math.min(last.size, size) * LEAST_EQUAL) {
      Object.assign(last, { to: change.to, newTo: change.newTo, size: last.size + size });
    } else joined.push({ ...change, size });
  }
  return joined;
}

// A text that is new could often start at several words and be the same. It is easier to read from the start of a line or
// of a sentence.
function slide(change, last, next, mine, theirs) {
  const isNew = change.from === change.to;
  if (!isNew && change.newFrom !== change.newTo) return;
  const [words, start, end] = isNew ? [theirs, change.newFrom, change.newTo] : [mine, change.from, change.to];
  const key = isNew ? "newFrom" : "from";
  const above = Math.min(start - (last ? last[isNew ? "newTo" : "to"] : 0), 50);
  const below = Math.min((next ? next[key] : words.length) - end, 50);
  const score = (at) => (at === 0 || words[at - 1].places.at(-1)[0] < words[at].places[0][0] ? 2 : 0) + (at === 0 || /^[.!?:;]$/.test(words[at - 1].text) ? 1 : 0);
  let [best, move] = [score(start), 0];
  const check = (offset) => {
    if (score(start + offset) > best) [best, move] = [score(start + offset), offset];
  };
  for (let up = 1; up <= above && words[start - up].text === words[end - up].text; up++) check(-up);
  for (let down = 1; down <= below && words[start + down - 1].text === words[end + down - 1].text; down++) if (start + down < words.length) check(down);
  for (const name of ["from", "to", "newFrom", "newTo"]) change[name] += move;
}

const isNumber = (text) => /^(\d+(\.\d+)*|[.)])$/.test(text);

// For each line where something changed: the parts that did, if that is all of it, and if it moved. A line that moved can
// have another number in front of it, such as the one of a clause.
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
  let [at, isIn] = [0, false];
  const seen = new Map();
  for (const [index, { text, places }] of words.entries()) {
    while (at < changes.length && changes[at][to] <= index) at++;
    isIn = at < changes.length && changes[at][from] <= index;
    for (const [line] of places) {
      const mark = marks.get(line);
      if (!mark) continue;
      const position = seen.get(line) ?? 0;
      seen.set(line, position + 1);
      if (!isIn) mark.isWhole = false;
      if (partners[index] === -1 && !(position < 2 && isNumber(text))) mark.isMoved = false;
    }
  }
  for (const mark of marks.values()) mark.isMoved &&= mark.isUp !== undefined;
  return marks;
}

// Which lines to show together for each change: { old, now, at }, with the line of the new text where it goes.
function groupLines(changes, mine, theirs, [marks, newMarks]) {
  const lineOf = (words, at) => words[at]?.places[0][0];
  const lastLineOf = (words, at) => words[at]?.places.at(-1)[0];
  const linesOf = (words, from, to) => [...new Set(words.slice(from, to).flatMap(({ places }) => places.map(([line]) => line)))];
  // The line of the other text that has the word before the change, or the one after it.
  const partner = (words, at, others, before, after) => (at > 0 && lastLineOf(words, at - 1) === lineOf(words, at) ? lastLineOf(others, before) : lineOf(others, after));
  const groups = [];
  for (const { from, to, newFrom, newTo } of changes) {
    const [old, now] = [linesOf(mine, from, to), linesOf(theirs, newFrom, newTo)];
    const isWhole = [...old.map((line) => marks.get(line)), ...now.map((line) => newMarks.get(line))].every((mark) => mark.isWhole);
    if (!isWhole && old.length === 0) old.push(partner(theirs, newFrom, mine, from - 1, to));
    if (!isWhole && now.length === 0) now.push(partner(mine, from, theirs, newFrom - 1, newTo));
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
