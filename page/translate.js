// The lines of the result in the language of the page. They are compared as the command line writes them, so what
// changed is the same in every language, and this only says it with other words.
import { escapeUnsafe } from "../src/escape.js";
import { isList, Phrase, SLOT, Word } from "../src/phrase.js";

// Takes a line as a phrase, its pieces as [text, if it changed], and the translation of each phrase by its id. Returns
// the pieces of the translation. What comes from the file has the same marks. The words of a phrase can be in another
// order, so if one of them changed, all of them are marked.
export function translatePieces(phrase, pieces, translations) {
  const line = pieces.map(([text]) => text).join("");
  if (textOf(phrase) !== line) return pieces;
  const translation = new Translation(line, pieces, translations);
  translation.show(phrase, 0);
  return translation.pieces;
}

class Translation {
  pieces = [];
  #line;
  // Where the line changed, as [from, to].
  #changes = [];
  #translations;

  constructor(line, pieces, translations) {
    this.#line = line;
    this.#translations = translations;
    let at = 0;
    for (const [text, isChanged] of pieces) {
      if (isChanged) this.#changes.push([at, at + text.length]);
      at += text.length;
    }
  }

  // Adds a value of the phrase, which starts at this place of the line.
  show(value, start) {
    if (!(value instanceof Phrase)) this.#showText(start, start + textOf(value).length);
    else if (value instanceof Word) {
      this.#add(find(value.id, this.#translations) ?? value.id, this.#isChanged(start, start + value.id.length));
    } else if (isList(value)) this.#showList(value, start);
    else this.#showPhrase(value, start);
  }

  // What comes from the file stays as it is.
  #showText(start, end) {
    let next = start;
    for (const [from, to] of this.#changes) {
      if (to <= next || from >= end) continue;
      this.#add(this.#line.slice(next, Math.max(next, from)), false);
      this.#add(this.#line.slice(Math.max(next, from), Math.min(end, to)), true);
      next = Math.min(end, to);
    }
    this.#add(this.#line.slice(next, end), false);
  }

  #showList({ values, between }, start) {
    let place = start;
    for (const [index, item] of values.entries()) {
      if (index > 0) {
        this.show(between, place);
        place += textOf(between).length;
      }
      this.show(item, place);
      place += textOf(item).length;
    }
  }

  #showPhrase({ id, values }, start) {
    // Where each value is in the line.
    const places = [];
    let isOwnChanged = false;
    let place = start;
    for (const { value, text } of partsOf(id)) {
      const { length } = value === undefined ? text : textOf(values[value]);
      if (value === undefined) isOwnChanged ||= this.#isChanged(place, place + length);
      else places[value] = place;
      place += length;
    }
    for (const { value, text } of partsOf(find(id, this.#translations) ?? id)) {
      if (value === undefined) this.#add(text, isOwnChanged && text.trim() !== "");
      else this.show(values[value], places[value]);
    }
  }

  #add(text, isChanged) {
    if (!text) return;
    if (this.pieces.at(-1)?.[1] === isChanged) this.pieces.at(-1)[0] += text;
    else this.pieces.push([text, isChanged]);
  }

  // If something that can be seen changed between these places of the line.
  #isChanged(start, end) {
    return this.#changes.some(([from, to]) => /\S/.test(this.#line.slice(Math.max(from, start), Math.min(to, end))));
  }
}

// The words of a phrase as { text }, and its values as { value } with the index of each one.
const partsOf = (id) =>
  // The odd parts are the numbers of the values.
  id.split(SLOT).map((part, index) => (index % 2 === 1 ? { value: part - 1 } : { text: part }));

const textOf = (value) => escapeUnsafe(String(value));

// The spaces at the ends are not part of what is translated.
export function find(id, translations) {
  const [, before, own, after] = /^(\s*)(.*?)(\s*)$/s.exec(id);
  return Object.hasOwn(translations, own) ? before + translations[own] + after : undefined;
}
