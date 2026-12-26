import { isSame, list, say } from "./phrase.js";

// The formats that someone gave to a part of the text, apart from the text, so that a diff of the words stays as it is.
// Every value is a text or a phrase such as "bold" or "14 pt", and only what the style does not say already gets here.

// Past this size of the XML of a document, the formats could take the time or the memory that the text needs.
export const LARGEST_WITH_FORMATS = 50 * 1024 * 1024;
export const TOO_LARGE = say`(not shown: the document is too large)`;
const TOO_MANY = say`(not shown: there are too many)`;
// With more lines than this, nobody reads them and the text could go over the limit.
const MOST_LINES = 200_000;
// A style that is used less than this has no usual format: each part says its own.
const ENOUGH = 10;
const LONGEST = 40;
// A shorter part of a paragraph also says where it is.
const CLEAR = 15;

// A kind of format that is there or not, with the text for each case.
export const onOff = (name, on, off) => [[name], (all) => (all[name] ? on : off)];

export class Formatting {
  #keys;
  #all;
  #ofText;
  #paragraphs = [];
  #groups = new Map();

  // `keys` has all the kinds of format, in the order to show them. The usual one of the ones in `keys.everywhere` is
  // the same for the whole document, whatever the style.
  constructor(keys) {
    this.#keys = keys;
    this.#all = [...keys.paragraph, ...keys.text];
    this.#ofText = new Set(keys.text);
  }

  // The next paragraph:
  // - `group`: the name of its style. What most of its text has is said once.
  // - `own`: what it has and its style does not say, as { align: "align center" }.
  // - `style(key)`: what its style says, for a paragraph that does not have what the others do. Nothing if it needs no
  //   line.
  // - `pieces`: its text, as { text, format, skip }, where `format` is { own, style } and `skip` has the kinds that do
  //   not apply to this text. The ones with the same formats have the same `format`, not a copy.
  // - `skip`: the kinds that do not apply to this paragraph.
  add({ group, own, style, pieces, skip }) {
    const text = pieces.map((piece) => piece.text).join("");
    const seen = joined(pieces).filter(isSeen);
    if (seen.length === 0) return;
    const paragraph = { group, format: { own, style }, skip, text, pieces: seen };
    this.#paragraphs.push(paragraph);

    const { everywhere } = this.#keys;
    count(this.#group(""), everywhere, paragraph, 1);
    const found = this.#group(group);
    const ofParagraph = this.#keys.paragraph.filter((key) => !everywhere.includes(key));
    count(found, ofParagraph, paragraph, 1);
    for (const piece of seen) count(found, this.#keys.text, piece, piece.text.length);
  }

  #group(name) {
    const id = String(name);
    if (!this.#groups.has(id)) this.#groups.set(id, { name, size: 0, kinds: new Map() });
    const group = this.#groups.get(id);
    group.size++;
    return group.kinds;
  }

  // Nothing goes on after this, such as at the end of the text and before the headers. The lines of the text before it
  // can have a title.
  end(title) {
    this.#paragraphs.push({ title });
  }

  // The lines of each part, as { title, lines }. The first one has what most of the text has.
  sections() {
    const sections = [{ lines: [] }];
    const usual = new Map();
    for (const [id, group] of [...this.#groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const values = group.size < ENOUGH ? {} : mostOf(group.kinds);
      usual.set(id, values);
      const shown = this.#all.flatMap((key) => values[key] ?? []);
      if (shown.length === 0) continue;
      sections[0].lines.push(id ? say`Most text in ${group.name}: ${list(shown)}` : say`Most text: ${list(shown)}`);
    }
    const ends = this.#paragraphs.flatMap(({ pieces, title }, index) => (pieces ? [] : { index, title, lines: [] }));
    let current = 0;
    let total = 0;
    for (const { from, place, text } of this.#parts(usual)) {
      total++;
      if (total > MOST_LINES) return [{ lines: [TOO_MANY] }];
      while (ends[current].index < from) current++;
      ends[current].lines.push(say`${place}: ${text}`);
    }
    return [...sections, ...ends.map(({ title, lines }) => ({ title, lines }))];
  }

  // Each part of the text with formats of its own, in order. What starts and ends in the same place goes together.
  *#parts(usual) {
    const wholes = new Wholes();
    const lines = [];
    for (const [index, paragraph] of this.#paragraphs.entries()) {
      if (!paragraph.pieces) {
        wholes.closeAll();
        continue;
      }
      const values = { ...usual.get(String(paragraph.group)), ...usual.get("") };
      for (const key of this.#keys.paragraph) {
        if (!paragraph.skip?.has(key)) wholes.set(key, valueOf(paragraph, key, values), index);
      }
      const words = this.#wordsOf(paragraph, values, index, wholes);
      for (const line of this.#wordLines(words, index)) lines.push(line);
    }
    wholes.closeAll();

    for (const { from, to, values } of wholes.all()) lines.push({ from, to, words: [], text: this.#join(values) });
    // The order of the ones in the same paragraph stays as it is.
    const isPart = ({ words }) => Number(words.length > 0);
    lines.sort((a, b) => a.from - b.from || isPart(a) - isPart(b) || b.to - a.to);
    for (const { from, to, words, text } of lines) yield { from, place: this.#place(from, to, words), text };
  }

  // The words of a paragraph with formats that the rest of it does not have, as { start, end, values }. The ones that
  // all of it has go to `wholes`.
  #wordsOf({ pieces }, usual, index, wholes) {
    const parts = new Map();
    for (const key of usedIn(pieces, [...wholes.keys(), ...Object.keys(usual)])) {
      if (!this.#ofText.has(key)) continue;
      const spans = spansOf(pieces, key, usual);
      // Without text that this is about, such as the font of Chinese in a paragraph in English, it goes on.
      if (spans.length === 1) wholes.set(key, spans[0].value, index);
      if (spans.length < 2) continue;
      wholes.close(key);
      for (const { value, start, end } of spans) {
        if (!value) continue;
        const place = `${start} ${end}`;
        if (!parts.has(place)) parts.set(place, { start, end, values: {} });
        parts.get(place).values[key] = value;
      }
    }
    return [...parts.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  }

  // The words with the same formats go in one line, where the first of them is.
  #wordLines(words, index) {
    const lines = new Map();
    for (const { start, end, values } of words) {
      const text = this.#join(values);
      const id = String(text);
      if (!lines.has(id)) lines.set(id, { from: index, to: index, words: [], text });
      lines.get(id).words.push([start, end]);
    }
    return lines.values();
  }

  #join(values) {
    return list(this.#all.flatMap((key) => values[key] ?? []));
  }

  #place(from, to, words) {
    const { text } = this.#paragraphs[from];
    if (words.length === 0)
      return from === to ? quote(text) : say`${quote(text)} to ${quote(this.#paragraphs[to].text)}`;
    const parts = words.map(([start, end]) => text.slice(start, end).replace(AROUND, ""));
    const quotes = parts.map(quote).join(", ");
    const isClear = words.length === 1 && (parts[0].length >= CLEAR || !isSeen({ text: text.slice(0, words[0][0]) }));
    return isClear ? quotes : say`${quotes} in ${quote(text)}`;
  }
}

// The formats that whole paragraphs have, one after the other.
class Wholes {
  // For each kind of format, its value and where it starts and ends, until a paragraph has another one.
  #open = new Map();
  #found = new Map();

  keys() {
    return this.#open.keys();
  }

  // What the paragraph with this number has, or undefined if it has nothing of its own.
  set(key, value, index) {
    if (!isSame(this.#open.get(key)?.value, value)) {
      this.close(key);
      if (value) this.#open.set(key, { value, from: index });
    }
    if (value) this.#open.get(key).to = index;
  }

  close(key) {
    if (!this.#open.has(key)) return;
    const { value, from, to } = this.#open.get(key);
    this.#open.delete(key);
    const place = `${from} ${to}`;
    if (!this.#found.has(place)) this.#found.set(place, { from, to, values: {} });
    this.#found.get(place).values[key] = value;
  }

  closeAll() {
    for (const key of [...this.#open.keys()]) this.close(key);
  }

  // As { from, to, values }.
  all() {
    return this.#found.values();
  }
}

// Spaces and signs such as commas often have another format than the words next to them, and nobody sees it.
const isSeen = ({ text }) => /[^\s\p{P}]/u.test(text);
const AROUND = /^[\s\p{P}]+|[\s\p{P}]+$/gu;

// Programs cut the text wherever they want, so pieces with the same formats go together.
function joined(pieces) {
  const found = [];
  let at = 0;
  for (const { text, format, skip } of pieces) {
    const last = found.at(-1);
    at += text.length;
    if (last?.format === format && last.skip === skip) {
      last.texts.push(text);
      last.end = at;
    } else found.push({ texts: [text], format, skip, start: at - text.length, end: at });
  }
  return found.map(({ texts, ...piece }) => ({ ...piece, text: texts.join("") }));
}

function count(kinds, keys, item, weight) {
  for (const key of keys) {
    if (item.skip?.has(key)) continue;
    if (!kinds.has(key)) kinds.set(key, { total: 0, values: new Map() });
    const kind = kinds.get(key);
    kind.total += weight;
    const value = item.format.own[key];
    if (!value) continue;
    const id = String(value);
    if (!kind.values.has(id)) kind.values.set(id, { value, weight: 0 });
    kind.values.get(id).weight += weight;
  }
}

// What more than half of the text has.
function mostOf(kinds) {
  const usual = {};
  for (const [key, { total, values }] of kinds) {
    for (const { value, weight } of values.values()) if (weight * 2 > total) usual[key] = value;
  }
  return usual;
}

// What to say about a kind of format, or undefined if it is the usual one.
function valueOf({ format }, key, usual) {
  const own = format.own[key];
  return isSame(own, usual[key]) ? undefined : (own ?? format.style(key));
}

function usedIn(pieces, more) {
  const used = new Set(more);
  for (const format of new Set(pieces.map((piece) => piece.format))) {
    for (const key of Object.keys(format.own)) used.add(key);
  }
  return used;
}

// The parts of a paragraph with the same value, also the ones without any.
function spansOf(pieces, key, usual) {
  const spans = [];
  for (const piece of pieces) {
    if (piece.skip?.has(key)) continue;
    const value = valueOf(piece, key, usual);
    if (spans.length > 0 && isSame(spans.at(-1).value, value)) spans.at(-1).end = piece.end;
    else spans.push({ value, start: piece.start, end: piece.end });
  }
  return spans;
}

const EAST_ASIAN = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\ud840-\ud8bf]/;
// Word takes the font of signs and emojis from what is next to them, or from one that has them.
const ANY_FONT = /[\s\u2000-\u2bff\ud83c-\ud83e\ufe00-\ufe0f]/;

// A font that no letter uses is not shown.
export const LATIN = new Set(["eastAsia"]);
const WITHOUT_FONT = {
  any: new Set(["font", "eastAsia"]),
  asian: new Set(["font"]),
  latin: LATIN,
  other: LATIN,
};

// The parts of a text that take different fonts. `isSame` if the font of "a" is the one of "é" too.
export function cutByFont(text, isSame) {
  if (!/[^\x00-\x7f]/.test(text)) return [{ text, kind: "latin", skip: LATIN }];
  const pieces = [];
  for (const letter of text.match(/[\ud800-\udbff][\udc00-\udfff]|[^]/g)) {
    const kind = kindOf(letter, isSame);
    if (pieces.length > 0 && (kind === "any" || pieces.at(-1).kind === kind)) pieces.at(-1).text += letter;
    else pieces.push({ text: letter, kind, skip: WITHOUT_FONT[kind] });
  }
  return pieces;
}

function kindOf(letter, isSame) {
  if (ANY_FONT.test(letter[0])) return "any";
  if (EAST_ASIAN.test(letter[0])) return "asian";
  return letter > "\x7f" && !isSame ? "other" : "latin";
}

// The texts of the formats that are not the ones of the style. If the style says one thing for each part of a table,
// which are in `varies`, it is not known, so it shows all. `kinds` has what each kind of format depends on and its
// text, and `all` is `base` with `direct` over it.
export function compare(kinds, base, all, direct, varies) {
  const own = {};
  const says = {};
  for (const [key, [facts, show]] of Object.entries(kinds)) {
    if (!show) continue;
    says[key] = show(base);
    const changed = facts.filter((fact) => fact in direct);
    if (changed.length === 0) continue;
    const isKnown = !changed.some((fact) => varies?.has(fact));
    const shown = show(all);
    if (!isKnown || !isSame(shown, says[key])) own[key] = shown;
  }
  return { own, says };
}

export function quote(text) {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= LONGEST) return `"${line}"`;
  const start = line.slice(0, LONGEST);
  const space = start.lastIndexOf(" ");
  // At the end of a word, or if it is a long one, not in the middle of a letter.
  const cut = space > LONGEST / 2 ? start.slice(0, space) : start.replace(/[\ud800-\udbff]$/, "");
  return `"${cut.trimEnd()}…"`;
}
