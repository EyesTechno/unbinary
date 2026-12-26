// The values in the objects of a PDF. Dictionaries are a Map, and lists an array.

export class Name {
  constructor(name) {
    this.name = name;
  }
}
// Its bytes can be text in several encodings, or anything else.
export class Text {
  constructor(bytes) {
    this.bytes = bytes;
  }
}
// An object that is in another place, by its number.
export class Ref {
  constructor(number, generation) {
    this.number = number;
    this.generation = generation;
  }
}
// Data with its dictionary, which says how it is packed.
export class Stream {
  constructor(dict, data) {
    this.dict = dict;
    this.data = data;
  }
}
// A word that is not a value, such as "obj" or an instruction to draw.
export class Word {
  constructor(word) {
    this.word = word;
  }
}
