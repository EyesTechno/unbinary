// What unbinary says in its own words, apart from what comes from the file. The command line only needs the text, and
// the page can say the same in another language without touching the words of the document.

// The place of a value.
export const SLOT = /\{(\d+)\}/g;

export class Phrase {
  #text;

  // `id` is the text with {1}, {2}... in the places of the values, which can be other phrases.
  constructor(id, values = []) {
    this.id = id;
    this.values = values;
  }

  toString() {
    this.#text ??= fill(this.id, this.values, String);
    return this.#text;
  }

  toJSON() {
    return this.toString();
  }

  // Lines are texts for the rest of the code, which only looks if they are empty or takes the space at the end.
  trim() {
    return this.toString().trim();
  }

  trimEnd() {
    return new Phrase(this.id.trimEnd(), this.values);
  }
}

// Several values with the same between them, which can be a phrase too.
class List extends Phrase {
  constructor(items, between) {
    super("", items);
    this.between = between;
  }

  toString() {
    return this.values.join(this.between);
  }

  trimEnd() {
    return this;
  }
}

// say`font ${name}` is the phrase "font {1}". Every one needs its translation in page/texts, and the tests look for
// them.
export const say = (strings, ...values) =>
  new Phrase(
    strings.reduce((id, text, index) => `${id}{${index}}${text}`),
    values,
  );

// A name that the format of the file has for something, such as "center". One without a translation stays as it is,
// also if it is a phrase already.
export const word = (name) => (!name || name instanceof Phrase ? name : new Word(name));
export class Word extends Phrase {
  toString() {
    return this.id;
  }
}

export const list = (items, between = ", ") => (items.length > 0 ? new List(items, between) : "");

export function isSame(one, other) {
  if (one === other) return true;
  return one !== undefined && other !== undefined && String(one) === String(other);
}

export const isList = (value) => value instanceof List;

const fill = (id, values, show) => id.replace(SLOT, (_, number) => show(values[number - 1]));
