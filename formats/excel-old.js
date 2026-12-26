import { dateKind, NUMBER_FORMATS, showDate } from "../src/excel-dates.js";
import { ERRORS, showFormula } from "../src/excel-formulas.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { section } from "../src/office.js";
import { decoderOf, isOle, listStreams, Ole, olePropertyLines } from "../src/ole.js";
import { columnName, emptyRows, quoteText, Ranges, sortRanges } from "../src/sheet.js";

const STREAMS = ["Workbook", "WORKBOOK", "Book", "BOOK"];
const KINDS = { 1: "macros", 2: "chart", 6: "code" };
const STATES = { 1: "hidden", 2: "veryHidden" };
const NAMES = [
  "Consolidate_Area", "Auto_Open", "Auto_Close", "Extract", "Database", "Criteria", "Print_Area", "Print_Titles", "Recorder",
  "Data_Form", "Auto_Activate", "Auto_Deactivate", "Sheet_Title", "_FilterDatabase",
];

// The records of the file that have something to show.
const R = {
  end: 0x0a, protect: 0x12, password: 0x13, externalSheets: 0x17, name: 0x18, note: 0x1c, date1904: 0x22,
  externalName: 0x23, encrypted: 0x2f, more: 0x3c, pane: 0x41, codePage: 0x42, object: 0x5d, column: 0x7d, sheet: 0x85,
  numbers: 0xbd, richText: 0xd6, format: 0xe0, merged: 0xe5, strings: 0xfc, sharedText: 0xfd, book: 0x1ae, text: 0x1b6,
  link: 0x1b8, number: 0x203, label: 0x204, boolean: 0x205, result: 0x207, row: 0x208, array: 0x221, table: 0x236,
  window: 0x23e, smallNumber: 0x27e, numberFormat: 0x41e, shared: 0x4bc, tooltip: 0x800, start: 0x809,
};

// Some programs use the numbers of older versions.
const FORMULAS = new Set([0x06, 0x206, 0x406]);

export default {
  id: "excel-old",
  title: "Excel 97 to 2003",
  extensions: ["xls", "xlt"],

  matches: (file) => isOle(file) && findStream(new Ole(file.bytes)) !== undefined,

  *lines({ bytes }) {
    const ole = new Ole(bytes);
    const book = new Book(ole.read(findStream(ole)));
    let first = true;
    for (const sheet of book.sheets) {
      if (!first) yield "";
      first = false;
      const notes = [KINDS[sheet.kind], STATES[sheet.state]].filter(Boolean);
      yield `== Sheet: ${sheet.name}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
      // Charts have no cells, and code is in other streams.
      if (sheet.kind === 0 || sheet.kind === 1) yield* sheetLines(book, sheet.start);
    }
    yield* section("Names", book.nameLines());
    if (book.isLocked) yield* section("Protection", ["Locked: the list of sheets"]);
    yield* olePropertyLines(ole);
    yield* listStreams(ole);
  },
};

const findStream = (ole) => STREAMS.find((name) => ole.has(name));

// Yields { type, data, more }, where `more` has the rest of the ones that do not fit, until the end of this part of the file.
function* records(bytes, start) {
  let depth = 0;
  let at = start;
  while (at + 4 <= bytes.length) {
    const type = bytes.readUInt16LE(at);
    const read = () => {
      const from = at + 4;
      const to = from + bytes.readUInt16LE(at + 2);
      if (to > bytes.length) throw damaged();
      at = to;
      return bytes.subarray(from, to);
    };
    const data = read();
    const more = [];
    while (at + 4 <= bytes.length && bytes.readUInt16LE(at) === R.more) more.push(read());
    if (type === R.start) depth++;
    // A chart inside a sheet has its own start and end.
    if (depth <= 1) yield { type, data, more };
    if (type === R.end && --depth <= 0) return;
  }
}

class Book {
  sheets = [];
  version = 8;
  date1904 = false;
  isLocked = false;
  strings = [];
  #decoder = decoderOf(1252);
  #formats = [];
  #numberFormats = new Map(Object.entries(NUMBER_FORMATS).map(([id, code]) => [Number(id), code]));
  #names = [];
  // Other workbooks and add-ins, with their own names.
  #others = [];
  #places = [];

  constructor(bytes) {
    this.bytes = bytes;
    let isFirst = true;
    for (const { type, data, more } of records(bytes, 0)) {
      if (isFirst) {
        if (type !== R.start) throw damaged();
        const version = data.readUInt16LE(0);
        if (version !== 0x600 && version !== 0x500) throw new Unreadable("it is of a version of Excel that is too old");
        this.version = version === 0x600 ? 8 : 5;
        isFirst = false;
      }
      this.#read(type, data, more);
    }
    if (isFirst) throw damaged();
  }

  #read(type, data, more) {
    if (type === R.encrypted) throw new Unreadable("it is encrypted");
    else if (type === R.codePage) this.#decoder = decoderOf(data.readUInt16LE(0));
    else if (type === R.date1904) this.date1904 = data.readUInt16LE(0) === 1;
    else if (type === R.protect) this.isLocked = data.readUInt16LE(0) === 1;
    else if (type === R.sheet) {
      this.sheets.push({ start: data.readUInt32LE(0), state: data[4] & 3, kind: data[5], name: this.readText(data, 7, data[6]).text });
    } else if (type === R.strings) this.strings = readStrings([data, ...more]);
    else if (type === R.numberFormat) {
      const start = this.version === 8 ? 4 : 3;
      // Some programs cut the longest ones.
      const { text } = this.readText(data, start, Math.min(data[2], data.length - start - (this.version === 8 ? 1 : 0)));
      this.#numberFormats.set(data.readUInt16LE(0), text);
    } else if (type === R.format) this.#formats.push(data.readUInt16LE(2));
    else if (type === R.name) this.#names.push(this.#readName(data));
    else if (type === R.book) this.#others.push(this.#readBook(data, more));
    else if (type === R.externalName) this.#others.at(-1)?.names.push(this.readText(data, 7, data[6]).text);
    else if (type === R.externalSheets) {
      if (this.version === 5) this.#others.push({ ...this.#readOldBook(data), names: [] });
      else {
        const all = Buffer.concat([data, ...more]);
        for (let at = 2; at + 6 <= all.length; at += 6) {
          this.#places.push({ book: all.readUInt16LE(at), from: all.readInt16LE(at + 2), to: all.readInt16LE(at + 4) });
        }
      }
    }
  }

  // The new version says if the letters have one byte or two.
  readText(bytes, at, count) {
    const isNew = this.version === 8;
    const isWide = isNew && bytes.readUInt8(at) & 1;
    const start = at + (isNew ? 1 : 0);
    const end = start + count * (isWide ? 2 : 1);
    if (end > bytes.length) throw damaged();
    const part = bytes.subarray(start, end);
    return { text: isWide ? part.toString("utf16le") : isNew ? part.toString("latin1") : this.#decoder.decode(part), end };
  }

  #readName(data) {
    const flags = data.readUInt16LE(0);
    const { text, end } = this.readText(data, 14, data[3]);
    const size = data.readUInt16LE(4);
    return {
      name: flags & 0x20 ? `_xlnm.${NAMES[text.charCodeAt(0)] ?? "?"}` : text,
      sheet: data.readUInt16LE(8),
      pieces: data.subarray(end, end + size),
      extra: data.subarray(end + size),
    };
  }

  #readBook(data, more) {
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

  // In Excel 95, "\x03" and a name is a sheet of this file.
  #readOldBook(data) {
    const { text } = this.readText(data, 1, data[0]);
    if (text.startsWith("\x03") || text === "\x02" || text === "\x04") return { isOwn: true };
    const [, file, sheet] = /^(?:(.*)\])?(.*)$/s.exec(decodePath(text));
    return file === undefined ? { file: sheet, sheets: [] } : { file: file.replace(/\[(?=[^[]*$)/, ""), sheets: [sheet] };
  }

  dateKind(style) {
    const code = this.#numberFormats.get(this.#formats[style]);
    return code === undefined ? undefined : dateKind(code);
  }

  // The text before the "!" of a reference to another sheet.
  sheetOf(place, from, to) {
    if (this.version === 5) {
      if (place > 0) return quoteSheet(sheetName(this.#others[place - 1], 0));
      return this.#showSheets((index) => this.sheets[index]?.name, "", from, to);
    }
    const { book, from: first, to: last } = this.#places[place] ?? {};
    const other = this.#others[book];
    if (!other) return "#REF";
    if (other.isOwn) return this.#showSheets((index) => this.sheets[index]?.name, "", first, last);
    if (first === -2) return quoteSheet(other.file);
    return this.#showSheets((index) => other.sheets[index] ?? "#REF", filePrefix(other.file), first, last);
  }

  #showSheets(nameOf, prefix, from, to) {
    const [first, last] = [nameOf(from), nameOf(to)];
    if (first === undefined) return "#REF";
    return quoteSheet(prefix + (from === to || last === undefined ? first : `${first}:${last}`));
  }

  // The name with a number that starts at 1, of this workbook or of another one.
  nameOf(number, place) {
    const own = this.#names[number - 1]?.name;
    if (place === undefined) return own ?? "#NAME?";
    const { book, from } = this.version === 8 ? (this.#places[place] ?? {}) : { book: Math.abs(place) - 1 };
    const other = this.#others[book];
    if (!other) return "#NAME?";
    if (other.program) return `${other.program}!${other.names[number - 1] ?? "?"}`;
    if (!other.isOwn) return `${other.file ? `${quoteSheet(other.file)}!` : ""}${other.names[number - 1] ?? "#NAME?"}`;
    if (this.version === 5) return other.names[number - 1] ?? own ?? "#NAME?";
    // Some names are only of one sheet.
    const sheet = this.sheets[from] ?? this.sheets[(this.#names[number - 1]?.sheet ?? 0) - 1];
    return (sheet ? `${quoteSheet(sheet.name)}!` : "") + (own ?? "#NAME?");
  }

  nameLines() {
    // The ones that start like this only say that a function is newer than the file.
    return this.#names.filter(({ name }) => !name.startsWith("_xlfn.")).map(({ name, sheet, pieces, extra }) => {
      const where = sheet > 0 ? ` (${this.sheets[sheet - 1]?.name ?? sheet})` : "";
      return `${name}${where}: ${pieces.length > 0 ? tryFormula(this, pieces, extra) : ""}`;
    });
  }
}

const sheetName = (other, index) => (other ? filePrefix(other.file) + (other.sheets?.[index] ?? "") : "#REF");
const filePrefix = (file) => file.replace(/[^\\/]*$/, (name) => `[${name}]`);
// Without quotes, a name such as "S2" would be a cell.
const isSimple = (name) => /^(\[[\p{L}\p{N}_.]+\])?[\p{L}_][\p{L}\p{N}_.:]*$/u.test(name) && !/^([a-h]?[a-z]\d+|i[a-v]\d+|r\d*c?\d*|c\d*)$/i.test(name);
const quoteSheet = (name) => (isSimple(name) ? name : `'${name.replaceAll("'", "''")}'`);

// Excel writes the folders of another file with signs of its own.
function decodePath(text) {
  if (!/^[\x01\x02]/.test(text)) return text;
  // An address, after how long it is.
  if (text[1] === "\x05") return text.slice(3);
  return text.slice(1).replace(/\x01(.)|[\x02-\x08]/gs, (sign, letter) => {
    if (letter) return letter === "@" ? "\\\\" : `${letter}:\\`;
    return { "\x04": "..\\", "\x06": "", "\x07": "", "\x08": "" }[sign] ?? "\\";
  });
}

function tryFormula(...values) {
  try {
    return showFormula(...values);
  } catch (error) {
    // The rest of the sheet can still be read.
    if (error instanceof Unreadable || error instanceof RangeError) return "?";
    throw error;
  }
}

// All the texts of the cells. One can go on in the next record, and then its first byte says again if letters have two.
function readStrings(parts) {
  const strings = [];
  let part = 0;
  let at = 8;
  let left = parts[0].readUInt32LE(4);
  const next = () => {
    part++;
    at = 0;
    if (part >= parts.length) throw damaged();
  };
  const skip = (count) => {
    let rest = count;
    while (rest > 0) {
      if (at >= parts[part].length) next();
      const step = Math.min(rest, parts[part].length - at);
      at += step;
      rest -= step;
    }
  };
  for (; left > 0; left--) {
    if (at >= parts[part].length) {
      // Some programs say that there are more texts than there are.
      if (part + 1 >= parts.length) break;
      next();
    }
    const data = parts[part];
    let count = data.readUInt16LE(at);
    let flags = data.readUInt8(at + 2);
    at += 3;
    let after = 0;
    if (flags & 8) after += 4 * parts[part].readUInt16LE((at += 2) - 2);
    if (flags & 4) after += parts[part].readUInt32LE((at += 4) - 4);
    let text = "";
    while (count > 0) {
      if (at >= parts[part].length) {
        next();
        flags = parts[part].readUInt8(at++);
      }
      const width = flags & 1 ? 2 : 1;
      const step = Math.min(count, Math.floor((parts[part].length - at) / width));
      if (step === 0) throw damaged();
      text += parts[part].toString(width === 2 ? "utf16le" : "latin1", at, at + step * width);
      at += step * width;
      count -= step;
    }
    skip(after);
    strings.push(text);
  }
  return strings;
}

function* sheetLines(book, start) {
  const rows = new Map();
  const hidden = new Ranges();
  const hiddenRows = [];
  const [merged, links, comments, others] = [[], [], [], []];
  // Formulas that several cells share, by the first of them.
  const shared = new Map();
  const texts = new Map();
  let last;
  let pane;
  let isFrozen = false;
  let isProtected = false;
  let hasPassword = false;
  let object;

  const add = (row, column, cell) => {
    if (!rows.has(row)) rows.set(row, new Map());
    rows.get(row).set(column, cell);
    last = cell;
  };
  // The others say where the first one is, which is the one before this record and most times the first of the range.
  const share = (data, formula) => {
    shared.set(`${data.readUInt16LE(0)},${data[4]}`, formula);
    if (last?.place) shared.set(last.place, formula);
  };
  const place = (data) => [data.readUInt16LE(0), data.readUInt16LE(2)];
  const text = (value) => ({ value: quoteText(value) });
  const number = (value, style) => {
    const kind = book.dateKind(style);
    return { value: (kind && showDate(value, kind, book.date1904)) || String(value) };
  };

  if (start >= book.bytes.length) throw damaged();
  for (const { type, data, more } of records(book.bytes, start)) {
    if (type === R.sharedText) add(...place(data), text(book.strings[data.readUInt32LE(6)] ?? ""));
    else if (type === R.label || type === R.richText) add(...place(data), text(longText(book, data, 6, more)));
    else if (type === R.number) add(...place(data), number(data.readDoubleLE(6), data.readUInt16LE(4)));
    else if (type === R.smallNumber) add(...place(data), number(smallNumber(data, 6), data.readUInt16LE(4)));
    else if (type === R.numbers) {
      const [row, column] = place(data);
      for (let at = 4; at + 8 <= data.length; at += 6) add(row, column + (at - 4) / 6, number(smallNumber(data, at + 2), data.readUInt16LE(at)));
    } else if (type === R.boolean) add(...place(data), { value: data[7] ? showError(data[6]) : data[6] ? "TRUE" : "FALSE" });
    else if (FORMULAS.has(type)) {
      const size = data.readUInt16LE(20);
      const formula = { pieces: data.subarray(22, 22 + size), extra: data.subarray(22 + size) };
      add(...place(data), { ...formulaResult(data, number), formula, place: place(data).join() });
    } else if (type === R.result && last?.formula) last.value = quoteText(longText(book, data, 0, more));
    else if (type === R.shared || type === R.array) {
      const from = type === R.shared ? 8 : 12;
      const size = data.readUInt16LE(from);
      const formula = { pieces: data.subarray(from + 2, from + 2 + size), extra: data.subarray(from + 2 + size) };
      share(data, { ...formula, isArray: type === R.array });
    } else if (type === R.table) share(data, { table: rangeOf(data.readUInt16LE(0), data.readUInt16LE(2), data[4], data[5]) });
    else if (type === R.row && data.readUInt16LE(12) & 0x20) hiddenRows.push(data.readUInt16LE(0) + 1);
    else if (type === R.column && data.readUInt16LE(8) & 1) hidden.addWhole("hidden", "column", data.readUInt16LE(0) + 1, Math.min(256, data.readUInt16LE(2) + 1));
    else if (type === R.merged) {
      for (let at = 2; at + 8 <= data.length; at += 8) {
        merged.push(rangeOf(data.readUInt16LE(at), data.readUInt16LE(at + 2), data.readUInt16LE(at + 4), data.readUInt16LE(at + 6)));
      }
    } else if (type === R.window) isFrozen = (data.readUInt16LE(0) & 8) !== 0;
    else if (type === R.pane) pane = [data.readUInt16LE(2), data.readUInt16LE(0)];
    else if (type === R.protect) isProtected = data.readUInt16LE(0) === 1;
    else if (type === R.password) hasPassword = data.readUInt16LE(0) !== 0;
    else if (type === R.link) links.push(readLink(data));
    else if (type === R.object && data.length >= 8) object = data.readUInt16LE(6);
    else if (type === R.text && object !== undefined && more.length > 0) texts.set(object, readBoxText(data, more));
    else if (type === R.note) readNote(book, data, comments);
  }

  yield* rowLines(book, rows, shared);
  hiddenRows.sort((a, b) => a - b).forEach((row) => hidden.addWhole("hidden", "row", row));
  if (merged.length > 0) yield `[merged] ${sortRanges(merged).join(" ")}`;
  for (const [ranges] of hidden.all()) yield `[hidden] ${ranges}`;
  if (isFrozen && pane) {
    const parts = pane.map((count, index) => count && `${count} ${index ? "column" : "row"}${count === 1 ? "" : "s"}`);
    if (parts.some(Boolean)) yield `[frozen] ${parts.filter(Boolean).join(" and ")}`;
  }
  if (isProtected) yield `[protected] ${hasPassword ? "with a password" : "without a password"}`;
  const byRange = new Map(links.map(({ range, target }) => [range, target]));
  for (const range of sortRanges([...byRange.keys()])) yield `[link ${range}] ${byRange.get(range)}`;
  comments.sort((a, b) => a.row - b.row || a.column - b.column);
  for (const { row, column, author, object: id, text: own } of comments) {
    yield `[comment ${columnName(column + 1)}${row + 1}] ${author}: ${own ?? texts.get(id) ?? ""}`;
  }
}

function* rowLines(book, rows, shared) {
  let lastShown = -1;
  for (const row of [...rows.keys()].sort((a, b) => a - b)) {
    const cells = [];
    for (const [column, { value, formula }] of [...rows.get(row)].sort(([a], [b]) => a - b)) {
      const shown = formula ? `${formulaOf(book, formula, row, column, shared)}${value === "" ? "" : ` -> ${value}`}` : value;
      if (shown !== "") cells.push(`${columnName(column + 1)}: ${shown}`);
    }
    if (cells.length === 0) continue;
    if (row - lastShown > 1) yield emptyRows(row - lastShown - 1);
    yield cells.join(" | ");
    lastShown = row;
  }
}

function formulaOf(book, { pieces, extra }, row, column, shared) {
  if (pieces[0] !== 1 && pieces[0] !== 2) return `=${tryFormula(book, pieces, extra)}`;
  const found = pieces.length >= 5 ? shared.get(`${pieces.readUInt16LE(1)},${pieces.readUInt16LE(3)}`) : undefined;
  if (!found) return "=?";
  if (found.table) return `{data table ${found.table}}`;
  const text = tryFormula(book, found.pieces, found.extra, { base: { row, column } });
  return found.isArray ? `{=${text}}` : `=${text}`;
}

const rangeOf = (top, bottom, left, right) => {
  const [first, last] = [`${columnName(left + 1)}${top + 1}`, `${columnName(right + 1)}${bottom + 1}`];
  return first === last ? first : `${first}:${last}`;
};

const showError = (code) => ERRORS[code] ?? `#${code}`;

// Numbers with few digits only have 30 bits, of a whole number or of the start of a normal one, and can be a hundredth.
function smallNumber(data, at) {
  const bits = data.readInt32LE(at);
  let value;
  if (bits & 2) value = bits >> 2;
  else {
    const whole = Buffer.alloc(8);
    whole.writeInt32LE(bits & ~3, 4);
    value = whole.readDoubleLE(0);
  }
  return bits & 1 ? value / 100 : value;
}

function formulaResult(data, number) {
  if (data.readUInt16LE(12) !== 0xffff) return number(data.readDoubleLE(6), data.readUInt16LE(4));
  if (data[6] === 1) return { value: data[8] ? "TRUE" : "FALSE" };
  return { value: data[6] === 2 ? showError(data[8]) : "" };
}

function longText(book, data, at, more) {
  const count = data.readUInt16LE(at);
  if (more.length === 0) return book.readText(data, at + 2, count).text;
  if (book.version === 5) return book.readText(Buffer.concat([data, ...more]), at + 2, count).text;
  return joinText([data.subarray(at + 2), ...more], count);
}

// Text in several records, where each one says if its letters have one byte or two.
function joinText(parts, count) {
  let text = "";
  for (const part of parts) {
    if (text.length >= count || part.length === 0) break;
    const width = part[0] & 1 ? 2 : 1;
    text += part.toString(width === 2 ? "utf16le" : "latin1", 1, 1 + Math.min((count - text.length) * width, part.length - 1));
  }
  return text;
}

const readBoxText = (data, more) => joinText(more, data.length >= 12 ? data.readUInt16LE(10) : 0);

function readNote(book, data, comments) {
  const [row, column] = [data.readUInt16LE(0), data.readUInt16LE(2)];
  if (book.version === 8) {
    const author = book.readText(data, 10, data.readUInt16LE(8)).text;
    comments.push({ row, column, author, object: data.readUInt16LE(6) });
  } else if (row === 0xffff) {
    // The rest of the one before, which was too long.
    const text = book.readText(data, 6, data.length - 6).text;
    if (comments.length > 0) comments.at(-1).text += text;
  } else comments.push({ row, column, author: "", text: book.readText(data, 6, data.length - 6).text });
}

const URL_KIND = "e0c9ea79f9bace118c8200aa004ba90b";
const FILE_KIND = "0303000000000000c000000000000046";

function readLink(data) {
  const range = rangeOf(data.readUInt16LE(0), data.readUInt16LE(2), data.readUInt16LE(4), data.readUInt16LE(6));
  let at = 32;
  const flags = data.readUInt32LE(28);
  const wide = (bytes) => {
    if (at + bytes > data.length) throw damaged();
    return data.toString("utf16le", at, (at += bytes)).replace(/\0.*/s, "");
  };
  const text = () => wide(data.readUInt32LE((at += 4) - 4) * 2);
  let target = "";
  try {
    if (flags & 0x10) text();
    if (flags & 0x80) text();
    if (flags & 0x100) target = text();
    else if (flags & 1) {
      const kind = data.toString("hex", at, (at += 16));
      if (kind === URL_KIND) target = wide(data.readUInt32LE((at += 4) - 4));
      else if (kind === FILE_KIND) target = readFileLink();
      else return { range, target: "(of a kind that is not known)" };
    }
    if (flags & 8) {
      const inside = text();
      target += target ? `#${inside}` : inside;
    }
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof Unreadable)) throw error;
    target ||= "(damaged)";
  }
  return { range, target };

  function readFileLink() {
    const up = "..\\".repeat(Math.min(100, data.readUInt16LE(at)));
    const size = data.readUInt32LE(at + 2);
    const short = data.toString("latin1", at + 6, at + 6 + size).replace(/\0.*/s, "");
    at += 6 + size + 24;
    const rest = data.readUInt32LE((at += 4) - 4);
    if (rest === 0) return up + short;
    const length = data.readUInt32LE(at);
    at += 6;
    return up + wide(length);
  }
}

const damaged = () => new Unreadable("the workbook is damaged");
