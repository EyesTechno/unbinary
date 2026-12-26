// The lines of the result.
import { escapeUnsafe } from "../src/escape.js";
import { make } from "./elements.js";
import { t, translateTitle } from "./i18n.js";

// If one of these changes, nobody could see what is different.
const showCodes = (text) =>
  text.replace(/[\u00a0\u00ad\u200b-\u200f\u2060]/g, (letter) => `\\u{${letter.charCodeAt(0).toString(16)}}`);
const hidden = (textContent) => make("span", { className: "hidden", textContent });
const asWord = (isUp) => (isUp ? "up" : "down");

export function makeRow({ kind, number, count, isUp, mark, pieces = [], hidden: rest, isTracked }) {
  if (kind === "arrived") return makePlace(isUp, t.arrived(isUp));
  if (kind === "left") {
    const text = escapeUnsafe(pieces.map(([piece]) => piece).join(""));
    return makePlace(isUp, `${t.left(count, isUp)}: `, make("q", { dir: "auto", textContent: text }));
  }
  const isTitle = kind === "title";
  const row = make(isTitle ? "h3" : "div", { className: `row ${kind}`, dir: "auto" });
  if (["removed", "added", "moved"].includes(kind)) {
    row.append(make("span", { className: "hidden", dir: "ltr", textContent: t[kind] }));
  }
  if (number) {
    row.append(make("span", { className: "number", dir: "ltr" }, hidden(`${t.row} `), String(number), hidden(": ")));
  }
  if (isTitle) {
    row.append(escapeUnsafe(translateTitle(pieces[0][0])));
    return row;
  }
  // The title of a section that is new, was removed or has another name.
  const isSection = kind !== "same" && pieces[0]?.[0].startsWith("== ");
  const changed = kind === "removed" ? "del" : "ins";
  if (isSection) row.classList.add("section");
  else if (mark) addMark(row, mark, changed);
  const shown = isSection ? sectionPieces(pieces) : pieces;
  for (const piece of (isTracked && trackedParts(shown)) || shown) row.append(makePiece(piece, changed));
  if (rest > 0) row.append(make("span", { className: "rest", textContent: t.rest(rest) }));
  return row;
}

// Where some lines went or came from.
const makePlace = (isUp, ...content) => make("div", { className: `row place ${asWord(isUp)}` }, ...content);

// The sign of a heading or of an item of a list, in words if it changed.
function addMark(row, { heading, depth, isChanged }, changed) {
  if (heading) row.classList.add("heading");
  else row.style.setProperty("--depth", depth + 1);
  if (isChanged) row.append(make(changed, { textContent: `${heading ? t.heading(heading) : t.item}: ` }));
  else if (!heading) row.append("• ");
}

function sectionPieces([[first, isChanged], ...others]) {
  return [[others.length > 0 ? first.slice(3) : translateTitle(first), isChanged], ...others];
}

// `change` is "added" or "deleted" if somebody tracked it in the document.
function makePiece([text, isChanged, change], changed) {
  const escaped = escapeUnsafe(text);
  const shown = isChanged ? make(changed, { textContent: showCodes(escaped) }) : escaped;
  if (!change) return shown;
  return make(change === "added" ? "u" : "s", {}, hidden(`(${t.tracked[change]}: `), shown, hidden(")"));
}

const SIGNS = { "{+": "added", "+}": "added", "[-": "deleted", "-]": "deleted" };

// The changes that somebody tracked in Word come as {+new+} and [-old-]. Returns the pieces without these signs, as
// [text, if it changed, added or deleted], or undefined if the signs are only text.
function trackedParts(pieces) {
  const parts = [];
  const open = [];
  for (const [text, isChanged] of pieces) {
    for (const part of text.split(/(\{\+|\+\}|\[-|-\])/)) {
      const change = SIGNS[part];
      if (change && (part === "{+" || part === "[-")) open.push(change);
      else if (change) {
        if (open.pop() !== change) return undefined;
      } else if (part) parts.push([part, isChanged, open.at(-1)]);
    }
  }
  return open.length === 0 ? parts : undefined;
}
