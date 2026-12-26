// The formats that someone gave to a part of the text, apart from the text, so that a diff of the words stays as it is.
// Every value is a text such as "bold" or "14 pt", and only what the style does not say already gets here.

// A style that is used less than this has no usual format: each part says its own.
const ENOUGH = 10;
const LONGEST = 40;
// A shorter part of a paragraph also says where it is.
const CLEAR = 15;

export class Formatting {
  #keys;
  #all;
  #ofText;
  #paragraphs = [];
  #groups = new Map();

  // `keys` has all the kinds of format, in the order to show them. The usual one of the ones in `keys.everywhere` is the
  // same for the whole document, whatever the style.
  constructor(keys) {
    this.#keys = keys;
    this.#all = [...keys.paragraph, ...keys.text];
    this.#ofText = new Set(keys.text);
  }

  // The next paragraph:
  // - `group`: the name of its style. What most of its text has is said once.
  // - `own`: what it has and its style does not say, as { align: "align center" }.
  // - `style(key)`: what its style says, for a paragraph that does not have what the others do. Nothing if it needs no line.
  // - `pieces`: its text, as { text, format, skip }, where `format` is { own, style } and `skip` has the kinds that do not
  //   apply to this text. The ones with the same formats have the same `format`, not a copy.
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
    count(found, this.#keys.paragraph.filter((key) => !everywhere.includes(key)), paragraph, 1);
    for (const piece of seen) count(found, this.#keys.text, piece, piece.text.length);
  }

  #group(name) {
    if (!this.#groups.has(name)) this.#groups.set(name, { size: 0, kinds: new Map() });
    const group = this.#groups.get(name);
    group.size++;
    return group.kinds;
  }

  // Nothing goes on after this, such as at the end of the text and before the headers.
  end() {
    this.#paragraphs.push(undefined);
  }

  *lines() {
    const usual = new Map();
    for (const [name, group] of [...this.#groups].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const values = group.size < ENOUGH ? {} : mostOf(group.kinds);
      usual.set(name, values);
      const shown = this.#all.flatMap((key) => values[key] ?? []);
      if (shown.length > 0) yield `Most text${name && ` in ${name}`}: ${shown.join(", ")}`;
    }
    for (const { place, text } of this.#parts(usual)) yield `${place}: ${text}`;
  }

  // Each part of the text with formats of its own, in order. What starts and ends in the same place goes together.
  *#parts(usual) {
    const open = new Map();
    const lines = [];
    const wholes = new Map();
    const close = (key) => {
      if (!open.has(key)) return;
      const { value, from, to } = open.get(key);
      open.delete(key);
      const place = `${from} ${to}`;
      if (!wholes.has(place)) wholes.set(place, { from, to, values: {} });
      wholes.get(place).values[key] = value;
    };
    for (const [index, paragraph] of this.#paragraphs.entries()) {
      if (!paragraph) {
        for (const key of [...open.keys()]) close(key);
        continue;
      }
      const values = { ...usual.get(paragraph.group), ...usual.get("") };
      const whole = (key, value) => {
        if (open.get(key)?.value !== value) {
          close(key);
          if (value) open.set(key, { value, from: index });
        }
        if (value) open.get(key).to = index;
      };
      for (const key of this.#keys.paragraph) if (!paragraph.skip?.has(key)) whole(key, valueOf(paragraph, key, values));

      const parts = new Map();
      for (const key of usedIn(paragraph.pieces, [...open.keys(), ...Object.keys(values)])) {
        if (!this.#ofText.has(key)) continue;
        const spans = spansOf(paragraph.pieces, key, values);
        // Without text that this is about, such as the font of Chinese in a paragraph in English, it goes on.
        if (spans.length === 1) whole(key, spans[0].value);
        else if (spans.length > 1) close(key);
        if (spans.length < 2) continue;
        for (const { value, start, end } of spans) {
          if (!value) continue;
          const place = `${start} ${end}`;
          if (!parts.has(place)) parts.set(place, { start, end, values: {} });
          parts.get(place).values[key] = value;
        }
      }
      // The words with the same formats go in one line, where the first of them is.
      const same = new Map();
      for (const { start, end, values: found } of [...parts.values()].sort((a, b) => a.start - b.start || b.end - a.end)) {
        const text = this.#join(found);
        if (!same.has(text)) {
          same.set(text, { from: index, to: index, words: [], text });
          lines.push(same.get(text));
        }
        same.get(text).words.push([start, end]);
      }
    }
    for (const key of [...open.keys()]) close(key);

    for (const { from, to, values } of wholes.values()) lines.push({ from, to, words: [], text: this.#join(values) });
    // The order of the ones in the same paragraph stays as it is.
    const isPart = ({ words }) => Number(words.length > 0);
    lines.sort((a, b) => a.from - b.from || isPart(a) - isPart(b) || b.to - a.to);
    for (const { from, to, words, text } of lines) yield { place: this.#place(from, to, words), text };
  }

  #join(values) {
    return this.#all.flatMap((key) => values[key] ?? []).join(", ");
  }

  #place(from, to, words) {
    const { text } = this.#paragraphs[from];
    if (words.length === 0) return from === to ? quote(text) : `${quote(text)} to ${quote(this.#paragraphs[to].text)}`;
    const parts = words.map(([start, end]) => text.slice(start, end).replace(AROUND, ""));
    const quotes = parts.map(quote).join(", ");
    const isClear = words.length === 1 && (parts[0].length >= CLEAR || !isSeen({ text: text.slice(0, words[0][0]) }));
    return isClear ? quotes : `${quotes} in ${quote(text)}`;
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
    if (value) kind.values.set(value, (kind.values.get(value) ?? 0) + weight);
  }
}

// What more than half of the text has.
function mostOf(kinds) {
  const usual = {};
  for (const [key, { total, values }] of kinds) {
    for (const [value, weight] of values) if (weight * 2 > total) usual[key] = value;
  }
  return usual;
}

const valueOf = ({ format }, key, usual) => (format.own[key] === usual[key] ? undefined : (format.own[key] ?? format.style(key)));

function usedIn(pieces, more) {
  const used = new Set(more);
  for (const format of new Set(pieces.map((piece) => piece.format))) for (const key of Object.keys(format.own)) used.add(key);
  return used;
}

// The parts of a paragraph with the same value, also the ones without any.
function spansOf(pieces, key, usual) {
  const spans = [];
  for (const piece of pieces) {
    if (piece.skip?.has(key)) continue;
    const value = valueOf(piece, key, usual);
    if (spans.length > 0 && spans.at(-1).value === value) spans.at(-1).end = piece.end;
    else spans.push({ value, start: piece.start, end: piece.end });
  }
  return spans;
}

export function quote(text) {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= LONGEST) return `"${line}"`;
  const start = line.slice(0, LONGEST);
  const space = start.lastIndexOf(" ");
  return `"${(space > LONGEST / 2 ? start.slice(0, space) : start.replace(/[\ud800-\udbff]$/, "")).trimEnd()}…"`;
}
