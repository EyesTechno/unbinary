// The words of a text with the places where they are, for texts whose lines end wherever the page was full.
import { isTitle } from "./diff.js";

const WORDS = new RegExp(
  [
    // The points between a title and its page in a table of contents, with or without spaces.
    String.raw`(?:[.·_…-] ?){4,}`,
    // Languages that do not put spaces between words go letter by letter.
    String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]`,
    // A word, a number, a date or an address, with the signs inside it: "3.5", "o'clock", "a@b.com".
    String.raw`[\p{L}\p{M}\p{N}]+(?:['’.,:/@_-][\p{L}\p{M}\p{N}]+)*`,
    String.raw`\S`,
  ].join("|"),
  "gu",
);
// The signs of a heading or of a list at the start of a line, which are not the same in a PDF and in a Word file.
const MARK = /^\s*(?:#{1,6} |[-•◦▪‣] )?/;
const DESCRIPTIONS = /^== (Styles|Properties|Bookmarks|Attachments|Normal format|Formats( of the .*)?)$/;
const HYPHEN = /^[-\u2010\u00ad]$/;
export const isWord = (text) => /[\p{L}\p{N}]/u.test(text);

// The words of the lines of two texts, each one as { text, places }, with the places as [line, start, end]. A word that
// was cut at the end of a line has two. `isLeftOut` has a function for each text that says which lines are not of it.
export function readBoth(texts, isLeftOut, isMixed) {
  const words = texts.map((lines, side) => readWords(lines, isLeftOut[side], isMixed));
  const known = new Set(words.flat().map(({ text }) => text));
  return words.map((all) => joinCutWords(all, known));
}

// The titles of pages are not part of the text.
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
      const isPoints = shown.length > 3 && !isWord(shown);
      words.push({ text: isPoints ? "…" : shown, places: [[line, index, index + shown.length]] });
    }
  }
  return words;
}

// Joins the words that were cut with a hyphen. If one of the two texts has the word with a hyphen in the middle of a
// line, the hyphen is part of it.
function joinCutWords(words, known) {
  const joined = [];
  let at = 0;
  while (at < words.length) {
    const [word, hyphen, rest] = words.slice(at, at + 3);
    if (!rest || !isCut(word, hyphen, rest)) {
      joined.push(word);
      at++;
      continue;
    }
    const whole = `${word.text}-${rest.text}`;
    const [[line, start]] = word.places;
    const [[, , end]] = hyphen.places;
    joined.push({
      text: known.has(whole) ? whole : word.text + rest.text,
      places: [[line, start, end], ...rest.places],
    });
    at += 3;
  }
  return joined;
}

// If the hyphen is right after the word, and the rest is in another line.
function isCut(word, hyphen, rest) {
  if (!HYPHEN.test(hyphen.text) || !isWord(word.text) || !/^\p{Ll}/u.test(rest.text)) return false;
  const [[line, , end]] = word.places;
  const [[hyphenLine, hyphenStart]] = hyphen.places;
  return hyphenLine === line && hyphenStart === end && rest.places[0][0] > line;
}
