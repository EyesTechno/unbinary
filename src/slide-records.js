import { Unreadable } from "./limits.js";

// The kinds of records of old PowerPoint files that say something about the text, with the names of the specification
// (MS-PPT and, from 0xf000, MS-ODRAW).
export const RECORD = {
  document: 0x03e8,
  slide: 0x03ee,
  slideAtom: 0x03ef,
  notes: 0x03f0,
  notesAtom: 0x03f1,
  slidePersistAtom: 0x03f3,
  slideShowInfo: 0x03f9,
  externalObjects: 0x0409,
  drawing: 0x040c,
  placeholder: 0x0bc3,
  outlineReference: 0x0f9e,
  textHeader: 0x0f9f,
  textWide: 0x0fa0,
  textStyle: 0x0fa1,
  textNarrow: 0x0fa8,
  string: 0x0fba,
  linkAtom: 0x0fd3,
  link: 0x0fd7,
  slideNumber: 0x0fd8,
  linkPlace: 0x0fdf,
  slideList: 0x0ff0,
  action: 0x0ff2,
  actionAtom: 0x0ff3,
  userEdit: 0x0ff5,
  dateTime: 0x0ff7,
  ownDate: 0x0ff8,
  header: 0x0ff9,
  footer: 0x0ffa,
  programTags: 0x1388,
  programTag: 0x138a,
  tagData: 0x138b,
  places: 0x1772,
  comment: 0x2ee0,
  shapes: 0xf002,
  group: 0xf003,
  shape: 0xf004,
  shapeProperties: 0xf00b,
  textBox: 0xf00d,
  childPlace: 0xf00f,
  clientData: 0xf011,
  groupProperties: 0xf122,
};
const HEADER_BYTES = 8;
const LOCKED = 0xf3d1c4df;
// A file for PowerPoint 95 and 97 has the slides twice. Only the ones of 97 are in this folder.
const NEWER = "PP97_DUALSTORAGE/";

// The records that follow one another in these bytes, as { type, instance, content }. A record can hold others.
export function recordsIn(bytes) {
  const records = [];
  for (let at = 0; at + HEADER_BYTES <= bytes.length;) {
    const start = at + HEADER_BYTES;
    const end = start + bytes.readUInt32LE(at + 4);
    const instance = bytes.readUInt16LE(at) >> 4;
    records.push({ type: bytes.readUInt16LE(at + 2), instance, content: bytes.subarray(start, end) });
    at = end;
  }
  return records;
}

export const childrenOf = (record) => (record ? recordsIn(record.content) : []);
export const findRecord = (records, type, instance) =>
  records.find((record) => record.type === type && (instance === undefined || record.instance === instance));
export const childOf = (record, ...path) => path.reduce((found, type) => findRecord(childrenOf(found), type), record);

// Each time that PowerPoint saves quickly, it adds the slides that changed at the end and leaves the old ones, which
// can have text that somebody deleted. This finds the last version of each one by its number.
export class SlideFile {
  #bytes;
  #places = new Map();
  #documentNumber;

  constructor(ole) {
    const folder = ole.has(`${NEWER}PowerPoint Document`) ? NEWER : "";
    this.#bytes = ole.read(`${folder}PowerPoint Document`);
    const user = ole.read(`${folder}Current User`);
    if (user.readUInt32LE(12) === LOCKED) throw new Unreadable("it is encrypted");
    this.#readPlaces(user.readUInt32LE(16));
  }

  get document() {
    return this.record(this.#documentNumber);
  }

  record(number) {
    const place = this.#places.get(number);
    return place === undefined ? undefined : this.#recordAt(place);
  }

  #recordAt(place) {
    const end = place + HEADER_BYTES + this.#bytes.readUInt32LE(place + 4);
    return recordsIn(this.#bytes.subarray(place, end))[0];
  }

  // From the last time that it was saved to the first one, so the first place found for a number is the good one.
  #readPlaces(last) {
    const seen = new Set();
    for (let at = last; at !== 0 && !seen.has(at);) {
      seen.add(at);
      const { type, content: edit } = this.#recordAt(at);
      if (type !== RECORD.userEdit) throw new Unreadable("the presentation is damaged");
      this.#documentNumber ??= edit.readUInt32LE(16);
      this.#addPlaces(this.#recordAt(edit.readUInt32LE(12)).content);
      at = edit.readUInt32LE(8);
    }
  }

  // Groups of places: the number of the first one in 20 bits, how many there are in 12 bits, and the places.
  #addPlaces(bytes) {
    for (let at = 0; at + 4 <= bytes.length;) {
      const start = bytes.readUInt32LE(at);
      const first = start & 0xfffff;
      const count = start >>> 20;
      for (let index = 0; index < count; index++) {
        const place = bytes.readUInt32LE(at + 4 + index * 4);
        if (!this.#places.has(first + index)) this.#places.set(first + index, place);
      }
      at += 4 + count * 4;
    }
  }
}
