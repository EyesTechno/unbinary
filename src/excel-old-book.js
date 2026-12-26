import { dateKind, NUMBER_FORMATS } from "./excel-dates.js";
import { showFormula } from "./excel-formulas.js";
import { damaged, readRecords, RECORD } from "./excel-old-records.js";
import { readStrings } from "./excel-old-strings.js";
import { Unreadable } from "./limits.js";
import { decoderOf } from "./ole.js";

// The names that Excel has for its own things, by their number.
const OWN_NAMES = [
  "Consolidate_Area",
  "Auto_Open",
  "Auto_Close",
  "Extract",
  "Database",
  "Criteria",
  "Print_Area",
  "Print_Titles",
  "Recorder",
  "Data_Form",
  "Auto_Activate",
  "Auto_Deactivate",
  "Sheet_Title",
  "_FilterDatabase",
];
const IS_OWN_NAME = 0x20;

const VERSIONS = { 0x600: 8, 0x500: 5 };

const READERS = {
  [RECORD.encrypted]: () => {
    throw new Unreadable("it is encrypted");
  },
  [RECORD.codePage]: (book, data) => book.setCodePage(data.readUInt16LE(0)),
  [RECORD.date1904]: (book, data) => {
    book.date1904 = data.readUInt16LE(0) === 1;
  },
  [RECORD.protect]: (book, data) => {
    book.isLocked = data.readUInt16LE(0) === 1;
  },
  [RECORD.sheet]: (book, data) => book.addSheet(data),
  [RECORD.strings]: (book, data, more) => {
    book.strings = readStrings([data, ...more]);
  },
  [RECORD.numberFormat]: (book, data) => book.addNumberFormat(data),
  [RECORD.format]: (book, data) => book.addFormat(data),
  [RECORD.name]: (book, data) => book.addName(data),
  [RECORD.book]: (book, data, more) => book.addOther(data, more),
  [RECORD.externalName]: (book, data) => book.addOtherName(data),
  [RECORD.externalSheets]: (book, data, more) => book.addOtherSheets(data, more),
};

// What is before the sheets: their names, the texts of the cells, the formats and the names of ranges.
export class Book {
  sheets = [];
  version = 8;
  date1904 = false;
  isLocked = false;
  strings = [];
  #decoder = decoderOf(1252);
  // The number format of each format of a cell.
  #formats = [];
  #numberFormats = new Map(Object.entries(NUMBER_FORMATS).map(([id, code]) => [Number(id), code]));
  #names = [];
  // Other workbooks and add-ins, with their own names.
  #others = [];
  // The sheets of this workbook or of another one that the formulas use.
  #places = [];

  constructor(bytes) {
    this.bytes = bytes;
    let isFirst = true;
    for (const { type, data, more } of readRecords(bytes, 0)) {
      if (isFirst) this.#readStart(type, data);
      isFirst = false;
      READERS[type]?.(this, data, more);
    }
    if (isFirst) throw damaged();
  }

  #readStart(type, data) {
    if (type !== RECORD.start) throw damaged();
    this.version = VERSIONS[data.readUInt16LE(0)];
    if (!this.version) throw new Unreadable("it is of a version of Excel that is too old");
  }

  get #isNew() {
    return this.version === 8;
  }

  // The new version says if the letters have one byte or two.
  readText(bytes, at, count) {
    const isWide = this.#isNew && (bytes.readUInt8(at) & 1) !== 0;
    const start = at + (this.#isNew ? 1 : 0);
    const end = start + count * (isWide ? 2 : 1);
    if (end > bytes.length) throw damaged();
    const part = bytes.subarray(start, end);
    if (!this.#isNew) return { text: this.#decoder.decode(part), end };
    return { text: part.toString(isWide ? "utf16le" : "latin1"), end };
  }

  setCodePage(page) {
    this.#decoder = decoderOf(page);
  }

  addSheet(data) {
    this.sheets.push({
      start: data.readUInt32LE(0),
      state: data[4] & 3,
      kind: data[5],
      name: this.readText(data, 7, data[6]).text,
    });
  }

  addNumberFormat(data) {
    const start = this.#isNew ? 4 : 3;
    // Some programs cut the longest ones.
    const most = data.length - start - (this.#isNew ? 1 : 0);
    const { text } = this.readText(data, start, Math.min(data[2], most));
    this.#numberFormats.set(data.readUInt16LE(0), text);
  }

  addFormat(data) {
    this.#formats.push(data.readUInt16LE(2));
  }

  addName(data) {
    const flags = data.readUInt16LE(0);
    const { text, end } = this.readText(data, 14, data[3]);
    const size = data.readUInt16LE(4);
    this.#names.push({
      name: flags & IS_OWN_NAME ? `_xlnm.${OWN_NAMES[text.charCodeAt(0)] ?? "?"}` : text,
      sheet: data.readUInt16LE(8),
      pieces: data.subarray(end, end + size),
      extra: data.subarray(end + size),
    });
  }

  addOther(data, more) {
    this.#others.push(this.#readOther(data, more));
  }

  #readOther(data, more) {
    const count = data.readUInt16LE(0);
    const kind = data.readUInt16LE(2);
    if (data.length === 4) return { isOwn: kind === 0x0401, names: [] };
    const all = Buffer.concat([data, ...more]);
    let { text, end } = this.readText(all, 4, kind);
    const sheets = [];
    for (let index = 0; index < count && end + 3 <= all.length; index++) {
      const sheet = this.readText(all, end + 2, all.readUInt16LE(end));
      sheets.push(sheet.text);
      end = sheet.end;
    }
    // A program that gives data, and what it is asked for.
    if (/^[^\x01\x02]+\x03/.test(text)) return { program: text.replace("\x03", "|"), names: [] };
    return { file: decodePath(text), sheets, names: [] };
  }

  addOtherName(data) {
    this.#others.at(-1)?.names.push(this.readText(data, 7, data[6]).text);
  }

  addOtherSheets(data, more) {
    if (!this.#isNew) {
      this.#others.push({ ...this.#readOldOther(data), names: [] });
      return;
    }
    const all = Buffer.concat([data, ...more]);
    for (let at = 2; at + 6 <= all.length; at += 6) {
      this.#places.push({ book: all.readUInt16LE(at), from: all.readInt16LE(at + 2), to: all.readInt16LE(at + 4) });
    }
  }

  // In Excel 95, "\x03" and a name is a sheet of this file.
  #readOldOther(data) {
    const { text } = this.readText(data, 1, data[0]);
    if (text.startsWith("\x03") || text === "\x02" || text === "\x04") return { isOwn: true };
    const [, file, sheet] = /^(?:(.*)\])?(.*)$/s.exec(decodePath(text));
    if (file === undefined) return { file: sheet, sheets: [] };
    return { file: file.replace(/\[(?=[^[]*$)/, ""), sheets: [sheet] };
  }

  dateKind(style) {
    const code = this.#numberFormats.get(this.#formats[style]);
    return code === undefined ? undefined : dateKind(code);
  }

  // The text before the "!" of a reference to another sheet.
  sheetOf(place, from, to) {
    const ownSheet = (index) => this.sheets[index]?.name;
    if (!this.#isNew) {
      if (place > 0) return quoteSheet(firstSheet(this.#others[place - 1]));
      return showSheets(ownSheet, "", from, to);
    }
    const { book, from: first, to: last } = this.#places[place] ?? {};
    const other = this.#others[book];
    if (!other) return "#REF";
    if (other.isOwn) return showSheets(ownSheet, "", first, last);
    if (first === -2) return quoteSheet(other.file);
    return showSheets((index) => other.sheets[index] ?? "#REF", filePrefix(other.file), first, last);
  }

  // The name with a number that starts at 1, of this workbook or of another one.
  nameOf(number, place) {
    const own = this.#names[number - 1];
    if (place === undefined) return own?.name ?? "#NAME?";
    const { book, from } = this.#isNew ? (this.#places[place] ?? {}) : { book: Math.abs(place) - 1 };
    const other = this.#others[book];
    if (!other) return "#NAME?";
    const name = other.names[number - 1];
    if (other.program) return `${other.program}!${name ?? "?"}`;
    if (!other.isOwn) return `${other.file ? `${quoteSheet(other.file)}!` : ""}${name ?? "#NAME?"}`;
    if (!this.#isNew) return name ?? own?.name ?? "#NAME?";
    // Some names are only of one sheet.
    const sheet = this.sheets[from] ?? this.sheets[(own?.sheet ?? 0) - 1];
    return `${sheet ? `${quoteSheet(sheet.name)}!` : ""}${own?.name ?? "#NAME?"}`;
  }

  nameLines() {
    // The ones that start like this only say that a function is newer than the file.
    const shown = this.#names.filter(({ name }) => !name.startsWith("_xlfn."));
    return shown.map(({ name, sheet, pieces, extra }) => {
      const where = sheet > 0 ? ` (${this.sheets[sheet - 1]?.name ?? sheet})` : "";
      return `${name}${where}: ${pieces.length > 0 ? this.formula(pieces, extra) : ""}`;
    });
  }

  // The text of a formula, or "?" if it is damaged: the rest can still be read.
  formula(pieces, extra, options) {
    try {
      return showFormula(this, pieces, extra, options);
    } catch (error) {
      if (error instanceof Unreadable || error instanceof RangeError) return "?";
      throw error;
    }
  }
}

function showSheets(nameOf, prefix, from, to) {
  const first = nameOf(from);
  const last = nameOf(to);
  if (first === undefined) return "#REF";
  return quoteSheet(prefix + (from === to || last === undefined ? first : `${first}:${last}`));
}

const firstSheet = (other) => (other ? filePrefix(other.file) + (other.sheets?.[0] ?? "") : "#REF");
const filePrefix = (file) => file.replace(/[^\\/]*$/, (name) => `[${name}]`);

const SHEET_NAME = /^(\[[\p{L}\p{N}_.]+\])?[\p{L}_][\p{L}\p{N}_.:]*$/u;
// Names that would be a cell without quotes, such as "S2" or "R1C1".
const LIKE_A_CELL = /^([a-h]?[a-z]\d+|i[a-v]\d+|r\d*c?\d*|c\d*)$/i;

function quoteSheet(name) {
  const isSimple = SHEET_NAME.test(name) && !LIKE_A_CELL.test(name);
  return isSimple ? name : `'${name.replaceAll("'", "''")}'`;
}

const PATH_SIGNS = { "\x04": "..\\", "\x06": "", "\x07": "", "\x08": "" };

// Excel writes the folders of another file with signs of its own.
function decodePath(text) {
  if (!/^[\x01\x02]/.test(text)) return text;
  // An address, after how long it is.
  if (text[1] === "\x05") return text.slice(3);
  return text.slice(1).replace(/\x01(.)|[\x02-\x08]/gs, (sign, letter) => {
    if (letter) return letter === "@" ? "\\\\" : `${letter}:\\`;
    return PATH_SIGNS[sign] ?? "\\";
  });
}
