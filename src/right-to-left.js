// Hebrew, Arabic and others go from right to left, but most PDF files store each line as it looks, from left to right.
// This puts the letters back in the order in which people read and write them.
const LETTERS = String.raw`\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}`;
const RIGHT_TO_LEFT = new RegExp(`[${LETTERS}]`, "u");
const MARKS = /^\p{M}+$/u;

// One letter for what each piece of a line is, so that patterns can look for what goes together:
// "R" for letters from right to left, "M" for the marks on them, "L" for other letters, "D" for digits, "S" for what
// can be between digits, "T" for what can be next to a number, and "N" for the rest.
function kindOf(piece) {
  if (MARKS.test(piece)) return "M";
  if (/\p{Nd}/u.test(piece)) return "D";
  if (RIGHT_TO_LEFT.test(piece)) return "R";
  if (/\p{L}/u.test(piece)) return "L";
  if (/^[.,:/+-]$/.test(piece)) return "S";
  return /^[%$€£₪°#]$/.test(piece) ? "T" : "N";
}

// Words from left to right and numbers stay as they are inside a text from right to left. The rest goes one by one.
const TOGETHER = /L(?:[^R]*L)?|T{0,3}D(?:S?D)*T{0,3}|[^]/g;
// The parts of a line from left to right that go the other way, and the ones between them.
const PARTS = /R(?:[^L]*[RM])?|[^R]+/g;

// Nearly all the text is below the first of these letters, and comparing numbers takes less than a pattern.
const FIRST = 0x590;
export const isRightToLeft = (text) => text.charCodeAt(0) >= FIRST && RIGHT_TO_LEFT.test(text);
export const hasRightToLeft = (text) => RIGHT_TO_LEFT.test(text);

// The lines of a page as text. Each one is text already, or `runs`: a list of pieces for each part of it that goes from
// left to right in the page, where a piece is what the file draws at once, such as a letter or "fi". The runs are in
// the order of the file.
export function inReadingOrder(lines) {
  if (lines.every((line) => typeof line === "string")) return lines;
  const isPageMostly = isMostly(lines.map((line) => (typeof line === "string" ? line : textOf(line))).join(""));
  return lines.map((line) => {
    if (typeof line === "string") return line;
    const text = textOf(line);
    const isWhole = isMostly(text) || (isPageMostly && !isInsideOther(text));
    return line.map((pieces) => orderRun(withMarks(pieces), isWhole)).join("");
  });
}

const textOf = (runs) => runs.map((pieces) => pieces.join("")).join("");

function isMostly(text) {
  const letters = text.match(/\p{L}/gu) ?? [];
  return letters.filter(isRightToLeft).length * 2 >= letters.length;
}

// If a line starts and ends with other letters, what goes from right to left is only a part of it.
function isInsideOther(text) {
  const [first] = /\p{L}/u.exec(text);
  const [, last] = /.*(\p{L})/su.exec(text);
  return !isRightToLeft(first) && !isRightToLeft(last);
}

function orderRun(pieces, isWhole) {
  if (isWhole) return turnAround(pieces);
  const parts = pieces.map(kindOf).join("").matchAll(PARTS);
  return Array.from(parts, ({ 0: kinds, index }) => {
    const part = pieces.slice(index, index + kinds.length);
    return kinds.startsWith("R") ? turnAround(part) : part.join("");
  }).join("");
}

function turnAround(pieces) {
  const together = pieces.map(kindOf).join("").matchAll(TOGETHER);
  const words = Array.from(together, ({ 0: kinds, index }) => pieces.slice(index, index + kinds.length).join(""));
  return withRightBrackets(words.reverse().join(""));
}

// Some files draw the marks of a letter after it, and others before it, because that is their order from left to right.
// Only the first ones need them in the same piece as their letter.
function withMarks(pieces) {
  const kinds = pieces.map(kindOf).join("");
  const isAfter = /M(?![RM])/.test(kinds) && !/(?<![RM])M/.test(kinds);
  if (!isAfter) return pieces;
  const joined = [];
  for (const [index, piece] of pieces.entries()) {
    if (kinds[index] === "M") joined[joined.length - 1] += piece;
    else joined.push(piece);
  }
  return joined;
}

const OTHER_WAY = {
  "(": ")",
  ")": "(",
  "[": "]",
  "]": "[",
  "{": "}",
  "}": "{",
  "<": ">",
  ">": "<",
  "«": "»",
  "»": "«",
};

// A bracket that opens a text from right to left looks like one that closes. Files say what it is or what it looks
// like.
function withRightBrackets(text) {
  if (isBalanced(text)) return text;
  const turned = text.replace(/[()[\]{}<>«»]/g, (bracket) => OTHER_WAY[bracket]);
  return isBalanced(turned) ? turned : text;
}

function isBalanced(text) {
  const open = [];
  for (const bracket of text.match(/[()[\]{}<>«»]/g) ?? []) {
    if ("([{<«".includes(bracket)) open.push(bracket);
    else if (open.pop() !== OTHER_WAY[bracket]) return false;
  }
  return open.length === 0;
}
