// The lines of the result.
import { escapeUnsafe } from "../src/escape.js";
import { make } from "./elements.js";
import { t, translateLabel, translateTitle } from "./i18n.js";

// If one of these changes, nobody could see what is different.
const showCodes = (text) => text.replace(/[\u00a0\u00ad\u200b-\u200f\u2060]/g, (letter) => `\\u{${letter.charCodeAt(0).toString(16)}}`);
const hidden = (textContent) => make("span", { className: "hidden", textContent });
const asWord = (isUp) => (isUp ? "up" : "down");

export function makeRow({ kind, number, count, isUp, mark, pieces = [], hidden: rest, isTracked, isPlain }) {
  if (kind === "arrived") return make("div", { className: `row place ${asWord(isUp)}`, textContent: t.arrived(isUp) });
  if (kind === "left") {
    return make("div", { className: `row place ${asWord(isUp)}` }, `${t.left(count, isUp)}: `, make("q", { dir: "auto", textContent: escapeUnsafe(pieces.map(([text]) => text).join("")) }));
  }
  const isTitle = kind === "title";
  const row = make(isTitle ? "h3" : "div", { className: `row ${kind}`, dir: "auto" });
  if (["removed", "added", "moved"].includes(kind)) row.append(make("span", { className: "hidden", dir: "ltr", textContent: t[kind] }));
  if (number) row.append(make("span", { className: "number", dir: "ltr" }, hidden(`${t.row} `), String(number), hidden(": ")));
  if (isTitle) {
    row.append(escapeUnsafe(translateTitle(pieces[0][0])));
    return row;
  }
  // The title of a section that is new, was removed or has another name.
  const isSection = kind !== "same" && pieces[0]?.[0].startsWith("== ");
  if (isSection) {
    row.classList.add("section");
    const [[first, isChanged], ...others] = pieces;
    pieces = [[others.length > 0 ? first.slice(3) : translateTitle(first), isChanged], ...others];
  } else if (mark) {
    if (mark.heading) row.classList.add("heading");
    else row.style.setProperty("--depth", mark.depth + 1);
    const sign = mark.isChanged ? `${mark.heading ? t.heading(mark.heading) : t.item}: ` : mark.heading ? "" : "• ";
    if (sign) row.append(mark.isChanged ? make(kind === "removed" ? "del" : "ins", { textContent: sign }) : sign);
  } else if (pieces.length > 0 && !isPlain) pieces = [[translateLabel(pieces[0][0]), pieces[0][1]], ...pieces.slice(1)];
  const tracked = isTracked ? trackedParts(pieces) : undefined;
  for (const [text, isChanged, change] of tracked ?? pieces) {
    const shown = isChanged ? make(kind === "removed" ? "del" : "ins", { textContent: showCodes(escapeUnsafe(text)) }) : escapeUnsafe(text);
    row.append(change ? make(change === "added" ? "u" : "s", {}, hidden(`(${t.tracked[change]}: `), shown, hidden(")")) : shown);
  }
  if (rest > 0) row.append(make("span", { className: "rest", textContent: t.rest(rest) }));
  return row;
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
