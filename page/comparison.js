import { File } from "../src/file.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { toText } from "../src/text.js";
import { findChanges, isTitle, makeHunks, markWords, pairLines, writeDiff } from "./diff.js";
import { withMemory } from "./memory.js";

// Less than in the command line, because a page has less memory.
LIMITS.unpackedBytes = 150 * 1024 * 1024;

// The sections where every line is the checksum of something, for those formats where the page tells them in its own way.
const CHECKSUMS = { default: "== Parts", pdf: "== Pages", zip: undefined };
// Fewer equal lines than this are not worth a button.
const SHORTEST_GAP = 4;
// How much of a line the page shows.
const LONGEST_SHOWN = 10_000;

// The reasons that only the page has.
export const ONLY_COMMAND = "it is of a kind that only the command line reads";

// Reads a file with the same code as the command line. Returns { lines, parts }, or { problem } with the reason.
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
  if (lines.at(-2) !== "== File") return { lines, parts: new Map() };
  lines.splice(-3);
  const title = id in CHECKSUMS ? CHECKSUMS[id] : CHECKSUMS.default;
  const at = title === undefined ? -1 : lines.lastIndexOf(title);
  if (at === -1) return { lines, parts: new Map() };
  const parts = lines.splice(at).slice(1);
  if (lines.at(-1) === "") lines.pop();
  return { lines, parts: new Map(parts.map((line, index) => (id === "pdf" ? [index + 1, line] : cutName(line)))) };
}

function cutName(line) {
  const [, name, rest] = /^(.*) (\d+ bytes [\da-f]+)$/.exec(line) ?? [undefined, line, ""];
  return [name, rest];
}

// Two files that can be read, ready to show.
export class Comparison {
  #before;
  #after;
  #changes;
  #rows;

  constructor(before, after) {
    this.#before = before.lines;
    this.#after = after.lines;
    this.#changes = findChanges(before.lines, after.lines);
    for (const change of this.#changes) {
      change.pairs = pairLines(before.lines.slice(change.from, change.to), after.lines.slice(change.newFrom, change.newTo));
    }
    this.parts = compareParts(before.parts, after.parts);
    this.#rows = this.#makeRows();
  }

  // How many lines changed, are new or are gone, and in which sections.
  summary() {
    const count = (isCounted) => {
      const counts = { changed: 0, added: 0, removed: 0 };
      const sections = new Map();
      const [titles, newTitles] = [titlesOf(this.#before), titlesOf(this.#after)];
      for (const { from, newFrom, pairs } of this.#changes) {
        for (const [index, newIndex] of pairs) {
          const [line, newLine] = [this.#before[from + index], this.#after[newFrom + newIndex]];
          if (!isCounted(line, newLine)) continue;
          counts[line === undefined ? "added" : newLine === undefined ? "removed" : "changed"]++;
          const title = newLine === undefined ? titles(from + index) : newTitles(newFrom + newIndex);
          sections.set(title, (sections.get(title) ?? 0) + 1);
        }
      }
      return { ...counts, sections: [...sections] };
    };
    const summary = count((line, newLine) => line || newLine);
    // Empty lines only count if there is nothing else.
    return summary.sections.length > 0 ? summary : count(() => true);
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

  equalRows(from, count) {
    return this.#before.slice(from, from + count).map(sameRow);
  }

  write(names) {
    return writeDiff(names, this.#before, this.#after, this.#changes);
  }

  *#makeRows() {
    let at = 0;
    for (const hunk of makeHunks(this.#changes, this.#before.length)) {
      yield* this.#makeGap(at, hunk.from);
      at = hunk.from;
      for (const { from, to, newFrom, pairs } of hunk.changes) {
        for (; at < from; at++) yield sameRow(this.#before[at]);
        for (const [index, newIndex] of pairs) {
          const [line, newLine] = [this.#before[from + index], this.#after[newFrom + newIndex]];
          const [old, now] = line === undefined || newLine === undefined ? [[[line, false]], [[newLine, false]]] : markWords(line, newLine);
          if (line !== undefined) yield { kind: "removed", ...cutPieces(old) };
          if (newLine !== undefined) yield { kind: "added", ...cutPieces(now) };
        }
        at = to;
      }
      for (; at < hunk.to; at++) yield sameRow(this.#before[at]);
    }
    if (this.#changes.length > 0) yield* this.#makeGap(at, this.#before.length);
  }

  // The lines that are equal, and the title of the section where the next ones are.
  *#makeGap(from, to) {
    if (to - from < SHORTEST_GAP) {
      for (let at = from; at < to; at++) yield sameRow(this.#before[at]);
      return;
    }
    let title = to - 1;
    while (title >= from && !isTitle(this.#before[title])) title--;
    yield { kind: "gap", from, count: to - from };
    if (title >= from && to < this.#before.length) yield { ...sameRow(this.#before[title]), isRepeated: true };
  }
}

const sameRow = (line) => ({ kind: isTitle(line) ? "title" : "same", ...cutPieces([[line, false]]) });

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

// Returns a function that gives the title of the section of each line, for lines in order.
function titlesOf(lines) {
  let at = -1;
  let title = "";
  return (index) => {
    while (at < index) if (isTitle(lines[++at])) title = lines[at];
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
