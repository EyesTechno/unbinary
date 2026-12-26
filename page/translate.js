// The lines of the result in the language of the page. They are compared as the command line writes them, so what changed is
// the same in every language, and this only says it with other words.
import { escapeUnsafe } from "../src/escape.js";
import { isList, Phrase, SLOT, Word } from "../src/phrase.js";

// Takes a line as a phrase, its pieces as [text, if it changed], and the translation of each phrase by its id. Returns the
// pieces of the translation. What comes from the file has the same marks. The words of a phrase can be in another order,
// so if one of them changed, all of them are marked.
export function translatePieces(phrase, pieces, translations) {
  const line = pieces.map(([text]) => text).join("");
  if (textOf(phrase) !== line) return pieces;
  const changes = [];
  let at = 0;
  for (const [text, isChanged] of pieces) {
    if (isChanged) changes.push([at, at + text.length]);
    at += text.length;
  }
  const found = [];
  const add = (text, isChanged) => {
    if (!text) return;
    if (found.at(-1)?.[1] === isChanged) found.at(-1)[0] += text;
    else found.push([text, isChanged]);
  };
  // If something that can be seen changed between these places of the line.
  const isChanged = (start, end) => changes.some(([from, to]) => from < end && to > start && /\S/.test(line.slice(Math.max(from, start), Math.min(to, end))));

  const show = (value, start) => {
    if (!(value instanceof Phrase)) {
      const end = start + textOf(value).length;
      let next = start;
      for (const [from, to] of changes) {
        if (to <= next || from >= end) continue;
        add(line.slice(next, Math.max(next, from)), false);
        add(line.slice(Math.max(next, from), Math.min(end, to)), true);
        next = Math.min(end, to);
      }
      add(line.slice(next, end), false);
    } else if (value instanceof Word) add(find(value.id, translations) ?? value.id, isChanged(start, start + value.id.length));
    else if (isList(value)) {
      let place = start;
      for (const [index, item] of value.values.entries()) {
        if (index > 0) {
          show(value.between, place);
          place += textOf(value.between).length;
        }
        show(item, place);
        place += textOf(item).length;
      }
    } else showPhrase(value, start);
  };

  const showPhrase = ({ id, values }, start) => {
    const places = [];
    let isOwnChanged = false;
    let place = start;
    for (const [index, part] of id.split(SLOT).entries()) {
      // The odd ones are the numbers of the values.
      if (index % 2 === 1) places[part - 1] = place;
      else isOwnChanged ||= isChanged(place, place + part.length);
      place += index % 2 === 1 ? textOf(values[part - 1]).length : part.length;
    }
    for (const [index, part] of (find(id, translations) ?? id).split(SLOT).entries()) {
      if (index % 2 === 1) show(values[part - 1], places[part - 1]);
      else add(part, isOwnChanged && part.trim() !== "");
    }
  };

  show(phrase, 0);
  return found;
}

const textOf = (value) => escapeUnsafe(String(value));

// The spaces at the ends are not part of what is translated.
export function find(id, translations) {
  const [, before, own, after] = /^(\s*)(.*?)(\s*)$/s.exec(id);
  return Object.hasOwn(translations, own) ? before + translations[own] + after : undefined;
}
