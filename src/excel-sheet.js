import { showDate } from "./excel-dates.js";
import { moveFormula } from "./excel-references.js";
import { decode, RULES, ruleLines } from "./excel-rules.js";
import { SETTINGS, settingLines } from "./excel-settings.js";
import { RichText } from "./excel-text.js";
import { isTrue, readOfficeXml } from "./office.js";
import { say } from "./phrase.js";
import { columnName, columnNumber, emptyRows, quoteText, Ranges, showNumber, sortRanges } from "./sheet.js";
import { readElement } from "./xml.js";

const WHOLE = new Set([...RULES, ...SETTINGS]);
// The texts that a cell can have, and what each one is.
const TEXTS = { "s:v": "value", "s:f": "formula" };
// How some person looked at the sheet, with filters and pages that are not the ones of the sheet.
const VIEWS = "s:customSheetViews";

// `book` has what the sheets share: { zip, date1904, strings, styles, showRows }. The last one writes the rows of a
// formula, as sayNearRows.
export const sheetLines = (book, part) => new Sheet(book, part).lines();

class Sheet {
  #book;
  #part;
  #row = 0;
  #column = 0;
  #lastShown = 0;
  // The cells of the row that is open, as text.
  #cells = [];
  // The cell that is open, and which of its texts is: "value" or "formula".
  #cell;
  #target;
  // Formulas that several cells share, by their number.
  #shared = new Map();
  #formats = new Ranges();
  #hidden = new Ranges();
  #merged = [];
  #others = [];

  constructor(book, part) {
    this.#book = book;
    this.#part = part;
  }

  // The rows come as they are read, because a sheet can be very large.
  *lines() {
    const { zip, styles } = this.#book;
    const events = readOfficeXml(zip, this.#part);
    for (const event of events) {
      if (event.open === VIEWS) readElement(event, events);
      else if (WHOLE.has(event.open)) this.#others.push(readElement(event, events));
      else if (this.#cell) this.#readCell(event);
      else if (event.open) this.#open(event.open, event.attributes);
      else if (event.close === "s:row" && this.#cells.length > 0) yield* this.#rowLines();
    }
    for (const [ranges, text] of this.#formats.all()) yield say`[format ${ranges}] ${text}`;
    if (this.#merged.length > 0) yield say`[merged] ${sortRanges(this.#merged).join(" ")}`;
    for (const [ranges] of this.#hidden.all()) yield say`[hidden] ${ranges}`;
    yield* settingLines(this.#others, zip, this.#part);
    yield* ruleLines(this.#others, styles);
  }

  #open(name, attributes) {
    if (name === "s:row") this.#openRow(attributes);
    else if (name === "s:c") this.#openCell(attributes);
    else if (name === "s:col") this.#addColumns(attributes);
    else if (name === "s:mergeCell") this.#merged.push(attributes.ref);
  }

  #openRow(attributes) {
    this.#row = Number(attributes.r ?? this.#row + 1);
    this.#column = 0;
    this.#cells = [];
    if (isTrue(attributes.customFormat)) {
      this.#formats.addWhole(this.#book.styles.describe(Number(attributes.s)), "row", this.#row);
    }
    if (isTrue(attributes.hidden)) this.#hidden.addWhole("hidden", "row", this.#row);
  }

  #openCell({ r: place, t: type = "n", s: style = 0 }) {
    this.#column = place ? columnNumber(/^[A-Z]*/i.exec(place)[0]) : this.#column + 1;
    this.#cell = { row: this.#row, column: this.#column, type, style: Number(style) };
    this.#formats.add(this.#book.styles.describe(this.#cell.style), this.#row, this.#column);
  }

  #addColumns({ min, max, style = 0, hidden }) {
    const from = Number(min);
    const to = Number(max);
    this.#formats.addWhole(this.#book.styles.describe(Number(style)), "column", from, to);
    if (isTrue(hidden)) this.#hidden.addWhole("hidden", "column", from, to);
  }

  #readCell(event) {
    const { open, close, attributes, text } = event;
    const cell = this.#cell;
    if (open === "s:is") cell.inline = new RichText();
    if (open === "s:f") Object.assign(cell, { formula: "", formulaAttributes: attributes });
    if (close === "s:c") this.#closeCell();
    else if (Object.hasOwn(TEXTS, open ?? close)) this.#target = TEXTS[open];
    else if (text && this.#target) cell[this.#target] = (cell[this.#target] ?? "") + text;
    else cell.inline?.add(event);
  }

  #closeCell() {
    const shown = this.#showCell(this.#cell);
    if (shown !== "") this.#cells.push(`${columnName(this.#cell.column)}: ${shown}`);
    this.#cell = undefined;
  }

  *#rowLines() {
    const empty = this.#row - this.#lastShown - 1;
    if (empty > 0) yield emptyRows(empty);
    else if (empty < 0) yield say`(row ${this.#row})`;
    yield this.#cells.join(" | ");
    this.#lastShown = this.#row;
  }

  #showCell(cell) {
    const value = this.#showValue(cell);
    if (cell.formula === undefined) return value;
    const formula = this.#showFormula(cell);
    // LibreOffice writes an error that somebody typed as a formula with only that error.
    if (cell.type === "e" && formula === `=${value}`) return value;
    return value === "" ? formula : `${formula} -> ${value}`;
  }

  #showValue({ type, value, inline, style }) {
    const { strings, styles, date1904 } = this.#book;
    if (type === "inlineStr") return showText(inline?.text ?? "");
    if (value === undefined) return "";
    if (type === "s") return showText(strings[Number(value)] ?? "");
    if (type === "str") return showText(value);
    if (type === "b") return isTrue(value) ? "TRUE" : "FALSE";
    if (type === "e" || type === "d") return value;
    const kind = styles.dateKind(style);
    const isDate = kind && value.trim() !== "" && Number.isFinite(Number(value));
    return (isDate && showDate(Number(value), kind, date1904)) || showNumber(value);
  }

  #showFormula({ row, column, formula, formulaAttributes: { t: type, si: group, ref } }) {
    const { showRows } = this.#book;
    if (type === "array") return `{=${showRows(formula, row)}}`;
    if (type === "dataTable") return `{data table ${ref}}`;
    if (type !== "shared") return `=${showRows(formula, row)}`;
    // Only the first cell of a group has the formula. The others move its references.
    if (formula) this.#shared.set(group, { row, column, formula });
    const base = this.#shared.get(group);
    if (!base) return "=?";
    return `=${showRows(moveFormula(base.formula, row - base.row, column - base.column), row)}`;
  }
}

const showText = (raw) => quoteText(decode(raw));
