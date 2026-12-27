import { Unreadable } from "../src/limits.js";
import { withLabel } from "../src/office.js";
import { isOle, Ole, olePropertyLines } from "../src/ole.js";
import { listStreams } from "../src/parts.js";
import { say } from "../src/phrase.js";
import { shapesOf } from "../src/slide-old-shapes.js";
import { readLinks, textsIn } from "../src/slide-old-text.js";
import { childOf, childrenOf, findRecord, RECORD, SlideFile } from "../src/slide-records.js";

const SLIDES = 0;
const NOTES = 2;
const HIDDEN = 0x0004;
const COMMENT_AUTHOR = 0;
const COMMENT_TEXT = 1;

export default {
  id: "powerpoint-old",
  title: "PowerPoint 97 to 2003",
  // Without .pot, which in most repositories is a text file with texts to translate.
  extensions: ["ppt", "pps"],

  matches: (file) => isOle(file) && new Ole(file.bytes).has("PowerPoint Document"),

  *lines({ bytes }) {
    const ole = new Ole(bytes);
    yield* slides(ole);
    yield* olePropertyLines(ole);
    yield* listStreams(ole);
  },
};

function slides(ole) {
  try {
    const file = new SlideFile(ole);
    const { document } = file;
    const links = readLinks(document);
    const notes = readNotes(file, document, links);
    const found = listOf(document, SLIDES).map(({ number, id, texts }) =>
      slideLines({ slide: file.record(number), outline: textsIn(texts, links), notes: notes.get(id), links }),
    );
    return found.flatMap((lines, index) => (index > 0 ? ["", ...lines] : lines));
  } catch (error) {
    if (error instanceof RangeError) throw new Unreadable("the presentation is damaged");
    throw error;
  }
}

// The slides or the notes of the document, as { number, id, texts }. `texts` has the records after each one.
function listOf(document, instance) {
  const found = [];
  for (const record of childrenOf(findRecord(childrenOf(document), RECORD.slideList, instance))) {
    if (record.type !== RECORD.slidePersistAtom) found.at(-1)?.texts.push(record);
    else found.push({ number: record.content.readUInt32LE(0), id: record.content.readUInt32LE(12), texts: [] });
  }
  return found;
}

// The lines of the notes, by the number of their slide.
function readNotes(file, document, links) {
  const notes = new Map();
  for (const { number, texts } of listOf(document, NOTES)) {
    const page = file.record(number);
    const slide = childOf(page, RECORD.notesAtom)?.content.readUInt32LE(0);
    const lines = shapesOf(page, textsIn(texts, links), links).flatMap((shape) => shape.lines);
    if (lines.length > 0) notes.set(slide, lines);
  }
  return notes;
}

function slideLines({ slide, outline, notes, links }) {
  if (!slide) return ["== Slide", "(its content is missing)"];
  const shapes = shapesOf(slide, outline, links);
  // The title is in the first line, which git diff repeats after each "@@".
  const title = shapes.find(({ isTitle }) => isTitle);
  const heading = title ? `: ${title.lines.join("<br>")}` : "";
  const flags = childOf(slide, RECORD.slideShowInfo)?.content.readUInt16LE(10) ?? 0;
  const lines = [`== Slide${heading}${flags & HIDDEN ? " (hidden)" : ""}`];
  for (const shape of shapes) if (shape !== title) lines.push(...shape.lines);
  if (notes) lines.push(...withLabel(say`[notes] `, notes));
  return [...lines, ...commentLines(slide)];
}

// PowerPoint 2002 added comments in a place that older versions do not read.
function* commentLines(slide) {
  for (const tag of childrenOf(childOf(slide, RECORD.programTags))) {
    if (tag.type !== RECORD.programTag) continue;
    for (const record of childrenOf(childOf(tag, RECORD.tagData))) {
      if (record.type !== RECORD.comment) continue;
      const parts = childrenOf(record);
      const read = (instance) => findRecord(parts, RECORD.string, instance)?.content.toString("utf16le") ?? "";
      const label = say`${say`[comment]`} ${read(COMMENT_AUTHOR)}: `;
      yield* withLabel(label, read(COMMENT_TEXT).split(/\r\n?|\n/));
    }
  }
}
