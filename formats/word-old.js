import { Unreadable } from "../src/limits.js";
import { section, withLabel } from "../src/office.js";
import { isOle, Ole, olePropertyLines } from "../src/ole.js";
import { isPageField, isPageNumber, PAGE_NUMBER } from "../src/page-numbers.js";
import { listStreams } from "../src/parts.js";
import { choiceInData } from "../src/old-forms.js";
import { say } from "../src/phrase.js";
import { changesIn, FORMAT, WordFile } from "../src/word-binary.js";
import { OldWordFormats } from "../src/word-old-formats.js";

const HEADERS = [
  say`header of even pages`,
  say`header`,
  say`footer of even pages`,
  say`footer`,
  say`header of the first page`,
  say`footer of the first page`,
];
const MARKS = [
  { table: "footnoteMarks", label: "footnote", size: 2 },
  { table: "endnoteMarks", label: "endnote", size: 2 },
  { table: "commentMarks", label: "comment", size: 30 },
];
const PICTURE = "[picture]";
const [CELL, LINE, PAGE, COLUMN] = ["\x07", "\x0b", "\x0c", "\x0e"];
const [NO_BREAK_HYPHEN, OPTIONAL_HYPHEN] = ["\x1e", "\x1f"];
// These two only mean something where the format of the text says so.
const [PICTURE_SIGN, DRAWING_SIGN] = ["\x01", "\x08"];
const [FIELD, RESULT, FIELD_END] = ["\x13", "\x14", "\x15"];

export default {
  id: "word-old",
  title: "Word 97 to 2003",
  extensions: ["doc", "dot"],

  matches: (file) => isOle(file) && new Ole(file.bytes).has("WordDocument"),

  *lines({ bytes }) {
    const ole = new Ole(bytes);
    const document = new Document(new WordFile(ole));
    yield* document.story("main");
    yield* section("Footnotes", [...document.notes("footnotes", (number) => say`[footnote ${number}] `)]);
    yield* section("Endnotes", [...document.notes("endnotes", (number) => say`[endnote ${number}] `)]);
    yield* section("Comments", [...document.comments()]);
    yield* section("Headers and footers", [...document.headers()]);
    yield* section("Text boxes", [...document.boxes()]);
    yield* section("Formats", document.formats());
    yield* olePropertyLines(ole);
    yield* listStreams(ole);
  },
};

class Document {
  #file;
  #styles;
  #fonts;
  // The marks of notes and comments in the text, by their place.
  #marks = new Map();
  #sectionEnds;

  constructor(file) {
    this.#file = file;
    this.#styles = readStyles(file.table("styles"));
    this.#fonts = readFonts(file.table("fonts"));
    for (const { table, label, size } of MARKS) {
      file.places(table, size).forEach(({ from }, index) => this.#marks.set(from, `[${label} ${index + 1}]`));
    }
    this.#sectionEnds = new Set(file.places("sections", 12).map(({ to }) => to - 1));
  }

  *story(name) {
    const { from, to } = this.#file.stories[name];
    yield* this.#blocks(from, to);
  }

  *notes(name, labelOf) {
    for (const [index, lines] of this.#parts(name)) yield* withLabel(labelOf(index + 1), lines);
  }

  *comments() {
    const authors = readTexts(this.#file.table("authors"));
    const marks = this.#file.places("commentMarks", 30);
    for (const [index, lines] of this.#parts("comments")) {
      const author = authors[marks[index]?.data.readUInt16LE(20)] ?? "";
      yield* withLabel(say`[comment ${index + 1}] ${author}: `, lines);
    }
  }

  *headers() {
    // The first six are the lines between the text and the notes.
    for (const [index, lines] of this.#parts("headers")) {
      if (index < 6 || !lines.some((line) => line.trim())) continue;
      yield* withLabel(say`[${HEADERS[index % 6]}] `, lines);
    }
  }

  *boxes() {
    for (const [, lines] of [...this.#parts("boxes", 22), ...this.#parts("headerBoxes", 22)]) {
      if (lines.some((line) => line.trim())) yield* withLabel(say`[text box] `, lines);
    }
  }

  // The text can be right in a file where a part of the formats is not.
  formats() {
    try {
      return this.#readFormats();
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof Unreadable)) throw error;
      return [say`(not shown: they are damaged)`];
    }
  }

  #readFormats() {
    const file = this.#file;
    const defaults = file.table("styles");
    const fonts = [14, 16, 18].map((at) => (defaults.length >= at + 2 ? defaults.readUInt16LE(at) : undefined));
    const formats = new OldWordFormats(file, this.#styles, this.#fonts, fonts);
    const { main, headers, ...others } = file.stories;
    formats.read(main.from, main.to, file.places("sections", 12));
    // The first six are the lines between the text and the notes.
    const [first] = file.places("headers").slice(6);
    if (first) formats.read(Math.min(headers.to, headers.from + first.from), headers.to);
    for (const name of ["footnotes", "endnotes", "boxes", "headerBoxes"]) {
      formats.read(others[name].from, others[name].to);
    }
    return formats.lines();
  }

  // The lines of each part of a story, such as each footnote. After the last one there is only an empty paragraph.
  *#parts(name, size = 0) {
    const { from, to } = this.#file.stories[name];
    if (from === to) return;
    for (const [index, place] of this.#file.places(name, size).slice(0, -1).entries()) {
      const start = from + place.from;
      const end = Math.min(to, from + place.to);
      if (start >= end) continue;
      const lines = [...this.#blocks(start, end)];
      // Each one ends with an empty paragraph.
      if (lines.length > 1 && lines.at(-1) === "") lines.pop();
      yield [index, lines];
    }
  }

  // Paragraphs, and tables as one line for each row.
  *#blocks(from, to) {
    // For each table inside another, the cells of its row that are complete, and the lines of the last one.
    const open = [];
    const close = () => {
      const { cells, lines } = open.pop();
      if (lines.length > 0) cells.push(lines.join("<br>"));
      const row = `| ${cells.join(" | ")} |`;
      if (open.length === 0) return [row];
      open.at(-1).lines.push(row);
      return [];
    };
    for (const { text, end, style, format, isPicture } of this.#paragraphs(from, to)) {
      const depth = depthOf(format);
      while (open.length > depth) yield* close();
      const lines = (this.#prefix(style, format) + text).split("\n");
      if (depth === 0) {
        yield* isPicture && lines[0] === text ? [say`[picture]`] : lines;
        continue;
      }
      while (open.length < depth) open.push({ cells: [], lines: [] });
      if (isOn(format, FORMAT.rowEnd) || isOn(format, FORMAT.innerRowEnd)) {
        yield* close();
        continue;
      }
      const { cells, lines: own } = open.at(-1);
      own.push(...lines);
      if (end === CELL || isOn(format, FORMAT.innerCell)) cells.push(own.splice(0).join("<br>"));
    }
    while (open.length > 0) yield* close();
  }

  *#paragraphs(from, to) {
    let text = "";
    let last;
    // If there is a picture, and not a person who wrote the same.
    let isPicture = false;
    const fields = new Fields(this.#file, from, to);
    const tracked = new Tracked();
    for (const { text: letters, at: start, format, paragraphAt } of this.#file.runs(from, to)) {
      const change = changeOf(format);
      const add = (part) => {
        if (part) text += tracked.next(change) + part;
      };
      for (let index = 0; index < letters.length; index++) {
        const at = start + index;
        const letter = letters[index];
        const sign = fields.at(at);
        if (sign !== undefined || fields.isHidden(at)) {
          add(sign);
          continue;
        }
        if (this.#isParagraphEnd(letter, at)) {
          // A new mark cuts a paragraph in two, and without its mark one joins the next, even if all the words stay.
          if (letter === "\r" && change) add("¶");
          const isOnlyPicture = isPicture && text === PICTURE;
          yield { text: text + tracked.next(), end: letter, isPicture: isOnlyPicture, ...paragraphAt(index) };
          text = "";
          isPicture = false;
          last = undefined;
          continue;
        }
        last = () => paragraphAt(index);
        add(this.#marks.get(at));
        const shown = this.#showLetter(letter, format);
        add(shown);
        if (shown === PICTURE) isPicture = true;
      }
    }
    if (last) yield { text: text + tracked.next(), end: "", ...last() };
  }

  #isParagraphEnd(letter, at) {
    return letter === "\r" || letter === CELL || (letter === PAGE && this.#sectionEnds.has(at));
  }

  // Undefined for the ones that have nothing to show.
  #showLetter(letter, format) {
    if (letter === LINE || letter === PAGE || letter === COLUMN) return "\n";
    if (letter === NO_BREAK_HYPHEN) return "\u2011";
    // This one only shows where a word can be cut.
    if (letter === OPTIONAL_HYPHEN) return undefined;
    if (format.has(FORMAT.symbol)) return this.#symbol(format.get(FORMAT.symbol));
    if (!isOn(format, FORMAT.isSpecial)) return letter;
    if (letter === PICTURE_SIGN) return isOn(format, FORMAT.isData) ? undefined : PICTURE;
    if (letter === DRAWING_SIGN) return "[drawing]";
    // The others are marks of notes, or what Word fills in, such as the date.
    return letter >= " " ? letter : undefined;
  }

  #symbol(value) {
    const code = value.readUInt16LE(2).toString(16).toUpperCase().padStart(4, "0");
    return `[symbol ${this.#fonts[value.readUInt16LE(0)] ?? "?"} ${code}]`;
  }

  #prefix(own, format) {
    const style = this.#styles[format.get(FORMAT.style)?.readUInt16LE(0) ?? own];
    if (style?.heading) return `${"#".repeat(style.heading)} `;
    const list = format.get(FORMAT.list)?.readUInt16LE(0) ?? style?.list ?? 0;
    if (list === 0 || list > 0x7ff) return "";
    const level = Math.min(8, format.get(FORMAT.level)?.[0] ?? style?.level ?? 0);
    return `${"  ".repeat(level)}- `;
  }
}

// The highest bit says that it is not what the style says, which never has any of these.
const isOn = (format, code) => ((format.get(code)?.[0] ?? 0) & 1) === 1;

function changeOf(format) {
  if (isOn(format, FORMAT.deleted)) return "deleted";
  return isOn(format, FORMAT.inserted) ? "inserted" : undefined;
}

// How many tables a paragraph is in, one inside the other.
function depthOf(format) {
  const depth = format.get(FORMAT.depth)?.readInt32LE(0);
  if (depth !== undefined) return Math.max(0, Math.min(depth, 50));
  return isOn(format, FORMAT.inTable) ? 1 : 0;
}

const STARTS = { deleted: "[-", inserted: "{+" };
const ENDS = { deleted: "-]", inserted: "+}" };

// Puts the signs of tracked changes where they start and end.
class Tracked {
  #open;

  next(change) {
    if (change === this.#open) return "";
    const end = ENDS[this.#open] ?? "";
    this.#open = change;
    return end + (STARTS[change] ?? "");
  }
}

// A field has what it does, which is hidden, and its last result. Links and the ones of forms show more.
class Fields {
  #signs = new Map();
  #hidden = [];
  #next = 0;
  #end = 0;

  constructor(file, from, to) {
    const open = [];
    for (const { text, at, format } of file.runs(from, to)) {
      for (const { index, 0: sign } of text.matchAll(/[\x01\x13-\x15]/g)) {
        const place = at + index;
        if (sign === PICTURE_SIGN) {
          if (open.length > 0 && isOn(format, FORMAT.isData)) open.at(-1).choice ??= choiceIn(file, format);
          continue;
        }
        this.#signs.set(place, "");
        if (sign === FIELD) open.push({ start: place });
        else if (sign === RESULT && open.length > 0) open.at(-1).result ??= place;
        else if (sign === FIELD_END && open.length > 0) {
          const { start, result = place, choice } = open.pop();
          const code = textIn(file, start + 1, Math.min(result, start + 5000));
          const isNumber = isPageField(code) && isPageNumber(textIn(file, result + 1, place));
          this.#hidden.push([start, isNumber ? place : result]);
          if (isNumber) this.#signs.set(place, PAGE_NUMBER);
          if (choice) this.#signs.set(place, choice);
          const url = linkIn(code);
          if (url && result < place - 1) this.#signs.set(result, "[").set(place, `](${url})`);
        }
      }
    }
    this.#hidden.sort(([a], [b]) => a - b);
  }

  // What to show for the sign of a field, or undefined if there is none here.
  at(place) {
    const sign = this.#signs.get(place);
    return sign && this.isHidden(place) ? "" : sign;
  }

  // The places come in order.
  isHidden(place) {
    while (this.#next < this.#hidden.length && this.#hidden[this.#next][0] < place) {
      this.#end = Math.max(this.#end, this.#hidden[this.#next][1]);
      this.#next++;
    }
    return place < this.#end;
  }
}

// The text of the document is right even if the data of a form is damaged.
function choiceIn(file, format) {
  try {
    return choiceInData(file.fieldData(format));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return undefined;
  }
}

function textIn(file, from, to) {
  let text = "";
  for (const run of file.runs(from, to)) text += run.text;
  return text;
}

// Where a link goes. The ones to a place in the same document, with "\\l", only show their text.
const linkIn = (code) => /^\s*HYPERLINK\s+(?:\\[hn]\s+)*"([^"]*)"/i.exec(code)?.[1].replaceAll("\\\\", "\\");

// For each style, the level if it is a heading, its list, and its changes of format.
function readStyles(bytes) {
  if (bytes.length === 0) return [];
  const styles = [];
  const base = bytes.readUInt16LE(4);
  for (let at = 2 + bytes.readUInt16LE(0); at + 2 <= bytes.length;) {
    const size = bytes.readUInt16LE(at);
    styles.push(readStyle(bytes.subarray(at + 2, at + 2 + size), base));
    at += 2 + size;
  }
  return styles.map((own) => {
    if (!own) return undefined;
    const merged = { ...own };
    // Styles take what they do not say from the one they are based on. The limit is for loops.
    for (let step = 0, style = styles[own.parent]; style && step < 20; step++, style = styles[style.parent]) {
      merged.heading ||= style.heading;
      merged.list ??= style.list;
      merged.level ??= style.level;
    }
    return merged;
  });
}

function readStyle(bytes, base) {
  // Some places have no style.
  if (bytes.length < base + 2) return undefined;
  const id = bytes.readUInt16LE(0) & 0xfff;
  const kind = bytes.readUInt16LE(2);
  const from = base + 4 + bytes.readUInt16LE(base) * 2;
  const name = bytes.toString("utf16le", base + 2, from - 2);
  // First the changes for the paragraph, after a number, and then the ones for its words.
  const parts = [];
  for (let at = from; at + 2 <= bytes.length && parts.length < 2;) {
    const part = bytes.subarray(at + 2, at + 2 + bytes.readUInt16LE(at));
    parts.push(part);
    // Each one starts at an even place.
    at += 2 + part.length + (part.length % 2);
  }
  const isParagraph = (kind & 15) === 1;
  const paragraph = new Map(isParagraph && parts[0] ? changesIn(parts[0].subarray(2)) : []);
  return {
    id,
    name,
    isParagraph,
    heading: id >= 1 && id <= 9 ? id : 0,
    parent: kind >> 4,
    paragraph,
    words: new Map(changesIn(parts[isParagraph ? 1 : 0] ?? Buffer.alloc(0))),
    list: paragraph.get(FORMAT.list)?.readUInt16LE(0),
    level: paragraph.get(FORMAT.level)?.[0],
  };
}

function readFonts(bytes) {
  const names = [];
  for (let at = 4; at < bytes.length; at += bytes[at] + 1) {
    names.push(bytes.toString("utf16le", at + 40, at + bytes[at] + 1).replace(/\0.*/s, ""));
  }
  return names;
}

// Texts with their length before them.
function readTexts(bytes) {
  const texts = [];
  for (let at = 0; at + 2 <= bytes.length;) {
    const end = at + 2 + bytes.readUInt16LE(at) * 2;
    texts.push(bytes.toString("utf16le", at + 2, end));
    at = end;
  }
  return texts;
}
