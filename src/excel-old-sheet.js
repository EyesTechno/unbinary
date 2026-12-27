import { showDate } from "./excel-dates.js";
import { ERRORS } from "./excel-formulas.js";
import { readLinkTarget } from "./excel-old-link.js";
import { damaged, joinText, readRecords, RECORD } from "./excel-old-records.js";
import { frozenLine } from "./excel-settings.js";
import { say } from "./phrase.js";
import { columnName, emptyRows, quoteText, Ranges, showNumber, sortRanges, withoutAuthor } from "./sheet.js";

const LAST_COLUMN = 256;
// The kind of the boxes with the text of the comments, among all the objects that are drawn over the cells.
const COMMENT_BOX = 0x19;

const READERS = {
  [RECORD.sharedText]: (sheet, data) => sheet.addText(data, sheet.book.strings[data.readUInt32LE(6)] ?? ""),
  [RECORD.label]: (sheet, data, more) => sheet.addText(data, sheet.readLongText(data, 6, more)),
  [RECORD.richText]: (sheet, data, more) => sheet.addText(data, sheet.readLongText(data, 6, more)),
  [RECORD.number]: (sheet, data) => sheet.addNumber(data, data.readDoubleLE(6)),
  [RECORD.smallNumber]: (sheet, data) => sheet.addNumber(data, readSmallNumber(data, 6)),
  [RECORD.numbers]: (sheet, data) => sheet.addNumbers(data),
  [RECORD.boolean]: (sheet, data) => sheet.addValue(data, showBoolean(data)),
  [RECORD.formula]: (sheet, data) => sheet.addFormula(data),
  [RECORD.formula3]: (sheet, data) => sheet.addFormula(data),
  [RECORD.formula4]: (sheet, data) => sheet.addFormula(data),
  [RECORD.result]: (sheet, data, more) => sheet.addResult(data, more),
  [RECORD.shared]: (sheet, data) => sheet.share(data, { ...readPieces(data, 8), isArray: false }),
  [RECORD.array]: (sheet, data) => sheet.share(data, { ...readPieces(data, 12), isArray: true }),
  [RECORD.table]: (sheet, data) => sheet.share(data, { table: readShortRange(data) }),
  [RECORD.row]: (sheet, data) => sheet.addRow(data),
  [RECORD.column]: (sheet, data) => sheet.addColumn(data),
  [RECORD.merged]: (sheet, data) => sheet.addMerged(data),
  [RECORD.window]: (sheet, data) => {
    sheet.isFrozen = (data.readUInt16LE(0) & 8) !== 0;
  },
  [RECORD.pane]: (sheet, data) => {
    sheet.pane = [data.readUInt16LE(2), data.readUInt16LE(0)];
  },
  [RECORD.protect]: (sheet, data) => {
    sheet.isProtected = data.readUInt16LE(0) === 1;
  },
  [RECORD.password]: (sheet, data) => {
    sheet.hasPassword = data.readUInt16LE(0) !== 0;
  },
  [RECORD.link]: (sheet, data) => sheet.addLink(data),
  [RECORD.object]: (sheet, data) => sheet.addObject(data),
  [RECORD.text]: (sheet, data, more) => sheet.addBoxText(data, more),
  [RECORD.note]: (sheet, data) => sheet.addNote(data),
};

// `showRows` writes the rows of a formula, as sayNearRows.
export function* sheetLines(book, start, showRows) {
  if (start >= book.bytes.length) throw damaged();
  const sheet = new Sheet(book, showRows);
  for (const { type, data, more } of readRecords(book.bytes, start)) READERS[type]?.(sheet, data, more);
  yield* sheet.lines();
}

class Sheet {
  isFrozen = false;
  isProtected = false;
  hasPassword = false;
  pane;
  // The cells of each row, by their column.
  #rows = new Map();
  #lastCell;
  // Formulas that several cells share, by the first of them.
  #shared = new Map();
  #hidden = new Ranges();
  #hiddenRows = [];
  #merged = [];
  #links = new Map();
  #comments = [];
  // The texts over the cells by the number of their object, and the ones that are not of a comment.
  #boxTexts = new Map();
  #shapes = [];
  // What the next text is in, as { kind, number }.
  #lastObject;

  #showRows;

  constructor(book, showRows) {
    this.book = book;
    this.#showRows = showRows;
  }

  #add(row, column, cell) {
    if (!this.#rows.has(row)) this.#rows.set(row, new Map());
    this.#rows.get(row).set(column, cell);
    this.#lastCell = cell;
  }

  addValue(data, value) {
    this.#add(...readPlace(data), { value });
  }

  addText(data, text) {
    this.addValue(data, quoteText(text));
  }

  addNumber(data, number) {
    this.addValue(data, this.#showNumber(number, data.readUInt16LE(4)));
  }

  // Several numbers, one next to the other.
  addNumbers(data) {
    const [row, first] = readPlace(data);
    for (let at = 4, column = first; at + 8 <= data.length; at += 6, column++) {
      const value = this.#showNumber(readSmallNumber(data, at + 2), data.readUInt16LE(at));
      this.#add(row, column, { value });
    }
  }

  #showNumber(number, style) {
    const kind = this.book.dateKind(style);
    return (kind && showDate(number, kind, this.book.date1904)) || showNumber(String(number));
  }

  addFormula(data) {
    const formula = readPieces(data, 20);
    const place = readPlace(data);
    this.#add(...place, { value: this.#readResult(data), formula, place: place.join() });
  }

  #readResult(data) {
    if (data.readUInt16LE(12) !== 0xffff) return this.#showNumber(data.readDoubleLE(6), data.readUInt16LE(4));
    if (data[6] === 1) return data[8] ? "TRUE" : "FALSE";
    return data[6] === 2 ? showError(data[8]) : "";
  }

  // The text that a formula gives is in the next record.
  addResult(data, more) {
    if (this.#lastCell?.formula) this.#lastCell.value = quoteText(this.readLongText(data, 0, more));
  }

  // The others say where the first one is, which is the one before this record and most times the first of the range.
  share(data, formula) {
    this.#shared.set(`${data.readUInt16LE(0)},${data[4]}`, formula);
    if (this.#lastCell?.place) this.#shared.set(this.#lastCell.place, formula);
  }

  addRow(data) {
    if (data.readUInt16LE(12) & 0x20) this.#hiddenRows.push(data.readUInt16LE(0) + 1);
  }

  addColumn(data) {
    if (!(data.readUInt16LE(8) & 1)) return;
    const last = Math.min(LAST_COLUMN, data.readUInt16LE(2) + 1);
    this.#hidden.addWhole("hidden", "column", data.readUInt16LE(0) + 1, last);
  }

  addMerged(data) {
    for (let at = 2; at + 8 <= data.length; at += 8) this.#merged.push(readRange(data, at));
  }

  addLink(data) {
    this.#links.set(readRange(data, 0), readLinkTarget(data));
  }

  addObject(data) {
    if (data.length >= 8) this.#lastObject = { kind: data.readUInt16LE(4), number: data.readUInt16LE(6) };
  }

  addBoxText(data, more) {
    if (this.#lastObject === undefined || more.length === 0) return;
    const { kind, number } = this.#lastObject;
    const count = data.length >= 12 ? data.readUInt16LE(10) : 0;
    const text = joinText(more, count);
    this.#boxTexts.set(number, text);
    if (kind !== COMMENT_BOX && text.trim()) this.#shapes.push({ number, text });
  }

  addNote(data) {
    const [row, column] = readPlace(data);
    if (this.book.version === 8) {
      const author = this.book.readText(data, 10, data.readUInt16LE(8)).text;
      this.#comments.push({ row, column, author, object: data.readUInt16LE(6) });
      return;
    }
    const { text } = this.book.readText(data, 6, data.length - 6);
    if (row !== 0xffff) this.#comments.push({ row, column, author: "", text });
    // The rest of the one before, which was too long.
    else if (this.#comments.length > 0) this.#comments.at(-1).text += text;
  }

  readLongText(data, at, more) {
    const count = data.readUInt16LE(at);
    if (more.length === 0) return this.book.readText(data, at + 2, count).text;
    if (this.book.version === 5) return this.book.readText(Buffer.concat([data, ...more]), at + 2, count).text;
    return joinText([data.subarray(at + 2), ...more], count);
  }

  *lines() {
    yield* this.#rowLines();
    if (this.#merged.length > 0) yield say`[merged] ${sortRanges(this.#merged).join(" ")}`;
    this.#hiddenRows.sort((a, b) => a - b);
    for (const row of this.#hiddenRows) this.#hidden.addWhole("hidden", "row", row);
    for (const [ranges] of this.#hidden.all()) yield say`[hidden] ${ranges}`;
    if (this.isFrozen && this.pane) {
      const line = frozenLine(...this.pane);
      if (line) yield line;
    }
    if (this.isProtected) {
      yield say`[protected] ${this.hasPassword ? say`with a password` : say`without a password`}`;
    }
    for (const range of sortRanges([...this.#links.keys()])) yield say`[link ${range}] ${this.#links.get(range)}`;
    yield* this.#commentLines();
    yield* this.#shapeLines();
  }

  *#rowLines() {
    let lastShown = -1;
    for (const [row, cells] of [...this.#rows].sort(byNumber)) {
      const shown = [];
      for (const [column, cell] of [...cells].sort(byNumber)) {
        const text = this.#showCell(row, column, cell);
        if (text !== "") shown.push(`${columnName(column + 1)}: ${text}`);
      }
      if (shown.length === 0) continue;
      if (row - lastShown > 1) yield emptyRows(row - lastShown - 1);
      yield shown.join(" | ");
      lastShown = row;
    }
  }

  #showCell(row, column, { value, formula }) {
    if (!formula) return value;
    const text = this.#showFormula(formula, row, column);
    return value === "" ? text : `${text} -> ${value}`;
  }

  #showFormula({ pieces, extra }, row, column) {
    // Only the place of a formula that several cells share.
    const isShared = pieces[0] === 1 || pieces[0] === 2;
    if (!isShared) return `=${this.#showRows(this.book.formula(pieces, extra), row + 1)}`;
    if (pieces.length < 5) return "=?";
    const found = this.#shared.get(`${pieces.readUInt16LE(1)},${pieces.readUInt16LE(3)}`);
    if (!found) return "=?";
    if (found.table) return `{data table ${found.table}}`;
    const text = this.#showRows(this.book.formula(found.pieces, found.extra, { base: { row, column } }), row + 1);
    return found.isArray ? `{=${text}}` : `=${text}`;
  }

  *#commentLines() {
    this.#comments.sort((a, b) => a.row - b.row || a.column - b.column);
    for (const { row, column, author, object, text } of this.#comments) {
      const shown = text ?? this.#boxTexts.get(object) ?? "";
      yield say`[comment ${columnName(column + 1)}${row + 1}] ${author}: ${withoutAuthor(shown, author)}`;
    }
  }

  // Some programs do not say that the box of a comment is one.
  *#shapeLines() {
    const ofComments = new Set(this.#comments.map(({ object }) => object));
    for (const { number, text } of this.#shapes) {
      if (!ofComments.has(number)) yield say`[shape] ${withBreaks(text)}`;
    }
  }
}

// The paragraphs of a shape in one line, as in new files.
const withBreaks = (text) =>
  text
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .join("<br>");

const byNumber = ([a], [b]) => a - b;

const readPlace = (data) => [data.readUInt16LE(0), data.readUInt16LE(2)];

function readPieces(data, at) {
  const end = at + 2 + data.readUInt16LE(at);
  return { pieces: data.subarray(at + 2, end), extra: data.subarray(end) };
}

const readRange = (data, at) =>
  showRange(data.readUInt16LE(at), data.readUInt16LE(at + 2), data.readUInt16LE(at + 4), data.readUInt16LE(at + 6));
const readShortRange = (data) => showRange(data.readUInt16LE(0), data.readUInt16LE(2), data[4], data[5]);

function showRange(top, bottom, left, right) {
  const first = `${columnName(left + 1)}${top + 1}`;
  const last = `${columnName(right + 1)}${bottom + 1}`;
  return first === last ? first : `${first}:${last}`;
}

const showError = (code) => ERRORS[code] ?? `#${code}`;

function showBoolean(data) {
  if (data[7]) return showError(data[6]);
  return data[6] ? "TRUE" : "FALSE";
}

// Numbers with few digits only have 30 bits, of a whole number or of the start of a normal one, and can be a hundredth.
function readSmallNumber(data, at) {
  const bits = data.readInt32LE(at);
  const value = bits & 2 ? bits >> 2 : startOfDouble(bits & ~3);
  return bits & 1 ? value / 100 : value;
}

function startOfDouble(bits) {
  const whole = Buffer.alloc(8);
  whole.writeInt32LE(bits, 4);
  return whole.readDoubleLE(0);
}
