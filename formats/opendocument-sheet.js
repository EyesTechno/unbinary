import { sayNearRows } from "../src/excel-references.js";
import { child, section, withLabel } from "../src/office.js";
import { hasBody, propertyLines, Reader, readParts } from "../src/opendocument.js";
import { chartLines } from "../src/opendocument-charts.js";
import { repeated, spanned, tableItems } from "../src/opendocument-tables.js";
import { listOfficeParts } from "../src/parts.js";
import { say } from "../src/phrase.js";
import { columnName, emptyRows, quoteText, Ranges, showNumber, withoutAuthor } from "../src/sheet.js";

const NAMES = new Set(["table:named-range", "table:named-expression"]);
// The ones that are read at once. Some are only here to leave out what they have inside.
const WHOLE = new Set([
  "style:style",
  "table:table-row",
  "table:data-pilot-tables",
  "table:dde-links",
  "table:shapes",
  "table:tracked-changes",
  ...NAMES,
]);

export default {
  id: "opendocument-sheet",
  title: "OpenDocument sheet",
  extensions: ["ods", "ots"],

  matches: (file) => hasBody(file, "office:spreadsheet"),

  lines: ({ zip }) => new Book(zip, sayNearRows).lines(),
  linesInPlace: ({ zip }) => new Book(zip, (formula) => formula).lines(),
};

class Book {
  #names = [];
  // The styles of the sheets that nobody sees.
  #hidden = new Set();
  // The sheet that is open.
  #sheet;
  #isFirst = true;
  #zip;
  #showRows;

  // `showRows` writes the rows of a formula, as sayNearRows.
  constructor(zip, showRows) {
    this.#zip = zip;
    this.#showRows = showRows;
  }

  *lines() {
    for (const { open, close, attributes, element } of readParts(this.#zip, "content.xml", WHOLE)) {
      if (open) yield* this.#open(open, attributes);
      else if (element) yield* this.#read(element);
      else if (close === "table:table") {
        if (this.#sheet) yield* this.#sheet.endLines();
        this.#sheet = undefined;
      }
    }
    yield* section("Names", this.#names);
    yield* propertyLines(this.#zip);
    yield* listOfficeParts(this.#zip);
  }

  *#open(name, attributes) {
    if (name === "table:table") yield* this.#openSheet(attributes);
    else if (name === "table:table-source" && this.#sheet) yield "(a copy of a sheet of another file)";
    else if (name === "table:table-column") this.#sheet?.addColumns(attributes);
  }

  *#openSheet(attributes) {
    if (!this.#isFirst) yield "";
    this.#isFirst = false;
    this.#sheet = new Sheet(attributes["table:name"] ?? "", this.#zip, this.#showRows);
    const note = this.#hidden.has(attributes["table:style-name"]) ? " (hidden)" : "";
    yield `== Sheet: ${this.#sheet.name}${note}`;
  }

  // What is read at once.
  *#read(element) {
    const { name, attributes } = element;
    if (name === "table:table-row" && this.#sheet) yield* this.#sheet.row(element);
    else if (name === "table:shapes") this.#sheet?.addShapes(element);
    else if (name === "style:style") this.#addStyle(element);
    else if (NAMES.has(name)) this.#names.push(nameLine(attributes, this.#sheet));
  }

  #addStyle(style) {
    const properties = child(style, "style:table-properties") ?? child(style, "style:properties");
    if (properties?.attributes["table:display"] === "false") this.#hidden.add(style.attributes["style:name"]);
  }
}

function nameLine(attributes, sheet) {
  const range = attributes["table:cell-range-address"];
  const value = range === undefined ? showFormula(attributes["table:expression"] ?? "") : showReference(range);
  return `${attributes["table:name"]}${sheet ? ` (${sheet.name})` : ""}: ${value}`;
}

// How a row or a column says that nobody sees it, or that a filter hides it.
const HIDDEN = new Set(["collapse", "filter"]);

class Sheet {
  #comments = [];
  #shapes = [];
  // The folders of the file with its charts and other objects.
  #objects = new Set();
  #merged = [];
  #hidden = new Ranges();
  #column = 1;
  #row = 1;
  #empty = 0;
  #reader = new Reader({ children: [] });
  #zip;
  #showRows;

  constructor(name, zip, showRows) {
    this.name = name;
    this.#zip = zip;
    this.#showRows = showRows;
  }

  addColumns(attributes) {
    const { count } = repeated({ attributes }, "columns");
    if (HIDDEN.has(attributes["table:visibility"])) {
      this.#hidden.addWhole("hidden", "column", this.#column, this.#column + count - 1);
    }
    this.#column += count;
  }

  // What goes after the rows, with the same words as in Excel.
  *endLines() {
    if (this.#merged.length > 0) yield say`[merged] ${this.#merged.join(" ")}`;
    for (const [ranges] of this.#hidden.all()) yield say`[hidden] ${ranges}`;
    yield* this.#comments;
    for (const text of this.#shapes) yield say`[shape] ${text}`;
    for (const folder of this.#objects) yield* chartLines(this.#zip, folder, this.name);
  }

  // The text of the shapes inside an element, also if they are in groups, and its charts.
  addShapes(element) {
    for (const shape of element.children) {
      if (!shape.name?.startsWith("draw:")) continue;
      const own = shape.children.filter(({ name }) => name?.startsWith("text:"));
      const lines = [...this.#reader.blocks({ children: own })];
      // Every shape has a paragraph, even if nobody wrote in it.
      if (lines.some((line) => line.trim())) this.#shapes.push(lines.join("<br>"));
      const folder = shape.attributes["xlink:href"];
      if (shape.name === "draw:object" && folder) this.#objects.add(folder);
      this.addShapes(shape);
    }
  }

  *row(element) {
    // The formulas of a row that is there several times are the same in all of them, so they are of no row.
    const isRepeated = repeated(element, "rows").count > 1;
    const cells = [];
    let column = 1;
    for (const cell of tableItems(element, "table:table-cell", "table:covered-table-cell")) {
      const comment = child(cell, "office:annotation");
      if (comment) this.#addComment(comment, `${columnName(column)}${this.#row}`);
      this.addShapes(cell);
      const shown = this.#showCell(cell, isRepeated);
      this.#addMerged(cell, column);
      const { times, note, count } = repeated(cell, "columns");
      if (shown !== "") {
        for (let index = 0; index < times; index++) cells.push(`${columnName(column + index)}: ${shown}${note}`);
      }
      column += count;
    }
    const { times, note, count } = repeated(element, "rows");
    if (HIDDEN.has(element.attributes["table:visibility"])) {
      this.#hidden.addWhole("hidden", "row", this.#row, this.#row + count - 1);
    }
    this.#row += count;
    if (cells.length === 0) {
      this.#empty += count;
      return;
    }
    if (this.#empty > 0) yield emptyRows(this.#empty);
    this.#empty = 0;
    for (let index = 0; index < times; index++) yield cells.join(" | ") + note;
  }

  #addMerged(cell, column) {
    const [columns, rows] = [spanned(cell, "columns"), spanned(cell, "rows")];
    if (columns === 1 && rows === 1) return;
    const end = `${columnName(column + columns - 1)}${this.#row + rows - 1}`;
    this.#merged.push(`${columnName(column)}${this.#row}:${end}`);
  }

  #addComment(comment, cell) {
    const author = child(comment, "dc:creator")?.children.join("") ?? comment.attributes["office:author"] ?? "";
    // One line, like the comments of Excel.
    const text = withoutAuthor([...this.#reader.blocks(comment)].join("\n"), author);
    this.#comments.push(...withLabel(say`[comment ${cell}] ${author}: `, [text]));
  }

  #showCell(cell, isRepeated) {
    const { attributes } = cell;
    if (attributes["table:formula"] === undefined) return this.#showValue(cell);
    const value = this.#showValue(cell, showResult);
    let formula = showFormula(attributes["table:formula"]);
    if (!isRepeated) formula = this.#showRows(formula, this.#row);
    if (attributes["table:number-matrix-rows-spanned"]) formula = `{${formula}}`;
    return value === "" ? formula : `${formula} -> ${value}`;
  }

  #showValue(cell, show = showNumber) {
    const { attributes, children } = cell;
    const text = () => {
      // Without its comment, and the images and shapes that go with it.
      const own = children.filter(({ name }) => name && !name.startsWith("draw:") && name !== "office:annotation");
      return [...this.#reader.blocks({ children: own })].join("\n");
    };
    // OpenOffice 1 had these names in another namespace.
    const valueOf = (name) => attributes[`office:${name}`] ?? attributes[`table:${name}`];
    const words = () => quoteText(valueOf("string-value") ?? text());
    if (attributes["calcext:value-type"] === "error") return text();
    switch (valueOf("value-type")) {
      case "float":
      case "percentage":
      case "currency":
        return valueOf("value") === undefined ? words() : show(valueOf("value"));
      case "date":
        return showDate(valueOf("date-value")) ?? words();
      case "time":
        return showTime(valueOf("time-value")) ?? words();
      case "boolean":
        return (valueOf("boolean-value") ?? text()).toUpperCase();
      default:
        return words();
    }
  }
}

// LibreOffice calculates the formulas again when it saves the file, and the last digits of a long result can change
// with the version or the computer.
const RESULT_DIGITS = 13;
function showResult(text) {
  const isLong = /\.\d{6,}/.test(text) && Number.isFinite(Number(text));
  return showNumber(isLong ? String(Number(Number(text).toPrecision(RESULT_DIGITS))) : text);
}

const withoutZeros = (seconds) =>
  seconds.replace(",", ".").replace(/(\.\d*?)0*$/, (_, fraction) => (fraction === "." ? "" : fraction));

const showDate = (value) =>
  value?.replace(/T(\d\d:\d\d:)(\d\d[.,]?\d*)/, (_, start, seconds) => ` ${start}${withoutZeros(seconds)}`);

function showTime(value) {
  const parts = /^(-?)P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:[.,]\d*)?)S)?$/.exec(value ?? "");
  if (!parts) return value;
  const [, sign, days = 0, hours = 0, minutes = "", seconds = ""] = parts;
  const [whole, fraction] = withoutZeros(seconds).split(".");
  const time = [String(Number(days) * 24 + Number(hours)), minutes, whole]
    .map((part) => part.padStart(2, "0"))
    .join(":");
  return sign + time + (fraction ? `.${fraction}` : "");
}

// Formulas have their references like [.A1:.B2] and [$Sheet.A1]. The brackets are not shown.
function showFormula(formula) {
  return formula
    .replace(/^(of|oooc):/, "")
    .replace(/"(?:[^"]|"")*"|\[((?:'(?:[^']|'')*'|[^\]'])*)\]/g, (whole, inside) =>
      inside === undefined ? whole : showReference(inside),
    );
}

const showReference = (text) => text.replace(/'(?:[^']|'')*'|(^|[: ])\./g, (whole, before) => before ?? whole);
