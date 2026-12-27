import { Decoder } from "./encoding.js";
import { childOf, childrenOf, findRecord, RECORD } from "./slide-records.js";

// PowerPoint fills these in on its own, and the file only has a star in their place.
const FILLED = {
  [RECORD.slideNumber]: "[slide number]",
  [RECORD.dateTime]: "[date]",
  [RECORD.ownDate]: "[date]",
  [RECORD.header]: "[header]",
  [RECORD.footer]: "[footer]",
};
const FILLED_ALONE = new Set(Object.values(FILLED));
const TITLE_KINDS = new Set([0, 6]);
const LINE_BREAK = /\v/g;
const LATIN = new Decoder("windows-1252");

// The formats of a paragraph that are in the file only if their bits are in a mask, in their order, with their size.
const PARAGRAPH_FORMATS = [
  [0x0000000f, 2],
  [0x00000080, 2],
  [0x00000010, 2],
  [0x00000040, 2],
  [0x00000020, 4],
  [0x00000800, 2],
  [0x00001000, 2],
  [0x00002000, 2],
  [0x00004000, 2],
  [0x00000100, 2],
  [0x00000400, 2],
  [0x00008000, 2],
];
const TAB_STOPS = 0x00100000;

// The texts among these records, as { isTitle, lines }. Each one starts with a header that says its kind.
export function textsIn(records, links) {
  const texts = [];
  for (const record of records) {
    if (record.type === RECORD.textHeader) texts.push([record]);
    else texts.at(-1)?.push(record);
  }
  return texts.map((parts) => ({
    isTitle: TITLE_KINDS.has(parts[0].content.readUInt32LE(0)),
    lines: linesOf(parts, links),
  }));
}

function linesOf(records, links) {
  const text = lettersOf(records);
  const style = findRecord(records, RECORD.textStyle);
  const levels = style ? levelsOf(style.content, text.length) : [];
  const signs = signsIn(records, links);

  const lines = [];
  let start = 0;
  for (const paragraph of text.split("\r")) {
    const end = start + paragraph.length;
    const level = levels.find(({ to }) => start < to)?.level ?? 0;
    const shown = withSigns(paragraph, start, signs).replace(LINE_BREAK, "\n");
    lines.push(...("  ".repeat(level) + shown).split("\n"));
    start = end + 1;
  }
  // A text with nothing else, such as the box with the number of the slide, says nothing.
  return lines.some((line) => line.trim() && !FILLED_ALONE.has(line)) ? lines : [];
}

// The file has two bytes for each letter, or one if all of them are of the West.
function lettersOf(records) {
  const wide = findRecord(records, RECORD.textWide);
  if (wide) return wide.content.toString("utf16le");
  const narrow = findRecord(records, RECORD.textNarrow);
  return narrow ? LATIN.decode(narrow.content) : "";
}

// What to put in the text, as { from, to, text } for what takes the place of some letters, in order.
function signsIn(records, links) {
  const signs = [];
  for (const [index, { type, content }] of records.entries()) {
    if (FILLED[type]) {
      const at = content.readUInt32LE(0);
      signs.push({ from: at, to: at + 1, text: () => FILLED[type] });
    } else if (type === RECORD.linkPlace) {
      const url = links.get(childOf(records[index - 1], RECORD.actionAtom)?.content.readUInt32LE(4));
      const from = content.readUInt32LE(0);
      const to = content.readUInt32LE(4);
      if (url && to > from) signs.push({ from, to, text: (words) => `[${words}](${url})` });
    }
  }
  return signs.sort((one, other) => one.from - other.from);
}

function withSigns(paragraph, start, signs) {
  let shown = "";
  let at = 0;
  for (const { from, to, text } of signs) {
    const first = Math.max(from - start, 0);
    const last = Math.min(to - start, paragraph.length);
    if (first < at || first >= last) continue;
    shown += paragraph.slice(at, first) + text(paragraph.slice(first, last));
    at = last;
  }
  return shown + paragraph.slice(at);
}

// The level of each part of the text, as { to, level }.
function levelsOf(bytes, length) {
  const levels = [];
  let to = 0;
  for (let at = 0; to < length && at + 10 <= bytes.length;) {
    to += bytes.readUInt32LE(at);
    levels.push({ to, level: Math.min(bytes.readUInt16LE(at + 4), 8) });
    at = endOfFormats(bytes, at + 6);
  }
  return levels;
}

function endOfFormats(bytes, start) {
  const mask = bytes.readUInt32LE(start);
  let at = start + 4;
  for (const [bits, size] of PARAGRAPH_FORMATS) if (mask & bits) at += size;
  if (mask & TAB_STOPS) at += 2 + bytes.readUInt16LE(at) * 4;
  for (const bits of [0x00010000, 0x000e0000, 0x00200000]) if (mask & bits) at += 2;
  return at;
}

// The addresses of the links of the presentation, by their number.
export function readLinks(document) {
  const links = new Map();
  for (const record of childrenOf(childOf(document, RECORD.externalObjects))) {
    if (record.type !== RECORD.link) continue;
    const parts = childrenOf(record);
    const url = findRecord(parts, RECORD.string, 1)?.content.toString("utf16le");
    const number = findRecord(parts, RECORD.linkAtom)?.content.readUInt32LE(0);
    if (url) links.set(number, url);
  }
  return links;
}
