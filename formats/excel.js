import { Styles } from "../src/excel-styles.js";
import { findMainPart, listParts, readOfficeXml, relationships } from "../src/office.js";
import { columnName, emptyRows, quoteText, Ranges } from "../src/sheet.js";

const KINDS = {
  chartsheet: "chart",
  dialogsheet: "dialog",
  xlMacrosheet: "macros",
  xlIntlMacrosheet: "macros",
};

export default {
  id: "excel",
  title: "Excel",
  extensions: ["xlsx", "xlsm", "xltx", "xltm"],

  matches: (file) => findMainPart(file, "s:workbook") !== undefined,

  *lines(file) {
    const { zip } = file;
    const main = findMainPart(file, "s:workbook");
    const links = relationships(zip, main);
    const partOf = (type) => links.find((link) => link.type === type && link.part && zip.has(link.part))?.part;
    const { sheets, names, date1904 } = readWorkbook(zip, main);
    const book = {
      zip,
      date1904,
      strings: readStrings(zip, partOf("sharedStrings")),
      styles: new Styles(zip, partOf("styles")),
    };

    let first = true;
    for (const { name, state, id } of sheets) {
      if (!first) yield "";
      first = false;
      const link = links.find((item) => item.id === id);
      const notes = [KINDS[link?.type], state !== "visible" && state].filter(Boolean);
      yield `== Sheet: ${name}${notes.length ? ` (${notes.join(", ")})` : ""}`;
      if (!link?.part || !zip.has(link.part)) {
        yield "(its content is missing)";
        continue;
      }
      yield* sheetLines(book, link.part);
      yield* commentLines(zip, link.part);
    }
    if (names.length > 0) {
      yield "";
      yield "== Names";
      yield* names;
    }
    if (book.styles.normal) {
      yield "";
      yield "== Normal format";
      yield book.styles.normal;
    }
    yield* listParts(zip);
  },
};

function readWorkbook(zip, part) {
  const sheets = [];
  const names = [];
  let date1904 = false;
  let name;
  for (const { open, close, attributes, text } of readOfficeXml(zip, part)) {
    if (open === "s:workbookPr") date1904 = isTrue(attributes.date1904);
    else if (open === "s:sheet") {
      sheets.push({ name: attributes.name, state: attributes.state ?? "visible", id: attributes["r:id"] });
    } else if (open === "s:definedName") {
      name = { label: attributes.name, sheet: attributes.localSheetId, formula: "" };
    } else if (close === "s:definedName") {
      const sheet = name.sheet === undefined ? "" : ` (${sheets[name.sheet]?.name ?? name.sheet})`;
      names.push(`${name.label}${sheet}: ${name.formula}`);
      name = undefined;
    } else if (text && name) name.formula += text;
  }
  return { sheets, names, date1904 };
}

function readStrings(zip, part) {
  const strings = [];
  if (!part) return strings;
  let current;
  for (const event of readOfficeXml(zip, part)) {
    if (event.open === "s:si") current = new RichText();
    else if (event.close === "s:si") {
      strings.push(current.text);
      current = undefined;
    } else current?.add(event);
  }
  return strings;
}

// Joins the pieces of a text with several formats, without the reading aids of Japanese text.
class RichText {
  text = "";
  #inText = false;
  #inPhonetic = false;

  add({ open, close, text }) {
    if (open === "s:rPh") this.#inPhonetic = true;
    else if (close === "s:rPh") this.#inPhonetic = false;
    else if (open === "s:t") this.#inText = true;
    else if (close === "s:t") this.#inText = false;
    else if (text && this.#inText && !this.#inPhonetic) this.text += text;
  }
}

function* sheetLines({ zip, strings, styles, date1904 }, part) {
  let row = 0;
  let column = 0;
  let lastShown = 0;
  let cells = [];
  let cell;
  let target;
  const shared = new Map();
  const formats = new Ranges();
  const hidden = new Ranges();
  const merged = [];

  for (const event of readOfficeXml(zip, part)) {
    const { open, close, attributes, text } = event;
    if (cell) {
      if (open === "s:v") target = "value";
      else if (open === "s:f") {
        target = "formula";
        cell.formula = "";
        cell.formulaAttributes = attributes;
      } else if (close === "s:v" || close === "s:f") target = undefined;
      else if (open === "s:is") cell.inline = new RichText();
      else if (close === "s:c") {
        const shown = showCell(cell);
        if (shown !== "") cells.push(`${columnName(cell.column)}: ${shown}`);
        cell = undefined;
      } else if (text && target) cell[target] = (cell[target] ?? "") + text;
      else cell.inline?.add(event);
    } else if (open === "s:row") {
      row = Number(attributes.r ?? row + 1);
      if (isTrue(attributes.customFormat)) formats.addWhole(styles.describe(Number(attributes.s)), "row", row);
      if (isTrue(attributes.hidden)) hidden.addWhole("hidden", "row", row);
      column = 0;
      cells = [];
    } else if (open === "s:c") {
      column = attributes.r ? columnNumber(/^[A-Z]*/i.exec(attributes.r)[0]) : column + 1;
      cell = { row, column, type: attributes.t ?? "n", style: Number(attributes.s ?? 0) };
      formats.add(styles.describe(cell.style), row, column);
    } else if (close === "s:row" && cells.length > 0) {
      const empty = row - lastShown - 1;
      if (empty > 0) yield emptyRows(empty);
      else if (empty < 0) yield `(row ${row})`;
      yield cells.join(" | ");
      lastShown = row;
    } else if (open === "s:col") {
      const [from, to] = [Number(attributes.min), Number(attributes.max)];
      formats.addWhole(styles.describe(Number(attributes.style ?? 0)), "column", from, to);
      if (isTrue(attributes.hidden)) hidden.addWhole("hidden", "column", from, to);
    } else if (open === "s:mergeCell") merged.push(attributes.ref);
  }
  for (const [ranges, text] of formats.all()) yield `[format ${ranges}] ${text}`;
  if (merged.length > 0) yield `[merged] ${sortRanges(merged).join(" ")}`;
  for (const [ranges] of hidden.all()) yield `[hidden] ${ranges}`;

  function showCell(cell) {
    const value = showValue(cell);
    if (cell.formula === undefined) return value;
    const formula = showFormula(cell);
    return value === "" ? formula : `${formula} -> ${value}`;
  }

  function showValue({ type, value, inline, style }) {
    if (type === "inlineStr") return showText(inline?.text ?? "");
    if (value === undefined) return "";
    if (type === "s") return showText(strings[Number(value)] ?? "");
    if (type === "str") return showText(value);
    if (type === "b") return isTrue(value) ? "TRUE" : "FALSE";
    if (type === "e" || type === "d") return value;
    const number = Number(value);
    if (value.trim() === "" || !Number.isFinite(number)) return value;
    const kind = styles.dateKind(style);
    return (kind && showDate(number, kind, date1904)) || String(number);
  }

  function showFormula({ row, column, formula, formulaAttributes: { t: type, si, ref } }) {
    if (type === "array") return `{=${formula}}`;
    if (type === "dataTable") return `{data table ${ref}}`;
    if (type !== "shared") return `=${formula}`;
    // Only the first cell of a group has the formula. The others move its references.
    if (formula) shared.set(si, { row, column, formula });
    const base = shared.get(si);
    if (!base) return "=?";
    return `=${moveFormula(base.formula, row - base.row, column - base.column)}`;
  }
}

function showText(raw) {
  return quoteText(raw.replace(/_x([\da-f]{4})_/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))));
}

const REFERENCE =
  /"(?:[^"]|"")*"|'(?:[^']|'')*'|\[[^\]]*\]|(?<![\w.$])(\$?)([A-Z]{1,3}):(\$?)([A-Z]{1,3})(?![\w.(!])|(?<![\w.$])(\$?)(\d+):(\$?)(\d+)(?![\w.(!])|(?<![\w.$])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w.(!])/gi;

function moveFormula(formula, rows, columns) {
  if (rows === 0 && columns === 0) return formula;
  const moveRow = (fixed, row) => (fixed ? `$${row}` : wrap(Number(row) + rows, 1_048_576));
  const moveColumn = (fixed, name) => (fixed ? `$${name}` : columnName(wrap(columnNumber(name) + columns, 16_384)));
  return formula.replace(REFERENCE, (whole, a, b, c, d, e, f, g, h, i, j, k, l) => {
    if (b) return `${moveColumn(a, b)}:${moveColumn(c, d)}`;
    if (f) return `${moveRow(e, f)}:${moveRow(g, h)}`;
    if (j) return moveColumn(i, j) + moveRow(k, l);
    return whole;
  });
}

// A reference that goes past one edge of the sheet comes back from the other.
const wrap = (number, size) => ((((number - 1) % size) + size) % size) + 1;

function columnNumber(name) {
  let number = 0;
  for (const letter of name.toUpperCase()) number = number * 26 + letter.charCodeAt(0) - 64;
  return number;
}

// By row and then by column. Excel does not keep any order.
function sortRanges(ranges) {
  const position = (range) => {
    const [, column, row] = /^([A-Z]*)(\d*)/i.exec(range);
    return [Number(row), columnNumber(column)];
  };
  const found = ranges.map((range) => [range, ...position(range)]);
  return found.sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([range]) => range);
}

const isTrue = (value) => value === "1" || value === "true";

const DAY = 86_400;

function showDate(number, kind, date1904) {
  // Excel shows these as "####", so the number is more useful.
  if (number < 0 || number >= 2_958_466) return undefined;
  const milliseconds = Math.round(number * DAY * 1000);
  const time = (total) => {
    const pad = (value) => String(value).padStart(2, "0");
    const seconds = Math.floor(total / 1000);
    const fraction = total % 1000 ? `.${String(total % 1000).padStart(3, "0")}` : "";
    return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}${fraction}`;
  };
  if (kind === "duration") return time(milliseconds);
  const days = Math.floor(milliseconds / (DAY * 1000));
  const rest = milliseconds % (DAY * 1000);
  if (days === 0 && !date1904) return time(rest);

  let date;
  // Excel counts a February 29 in 1900 that did not exist.
  if (days === 60 && !date1904) date = "1900-02-29";
  else {
    const start = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, days < 60 ? 31 : 30);
    date = new Date(start + days * DAY * 1000).toISOString().slice(0, 10);
  }
  return rest ? `${date} ${time(rest)}` : date;
}

function* commentLines(zip, sheet) {
  for (const { type, part } of relationships(zip, sheet)) {
    if (type !== "comments" || !part || !zip.has(part)) continue;
    const authors = [];
    let inAuthor = false;
    let comment;
    for (const event of readOfficeXml(zip, part)) {
      const { open, close, attributes, text } = event;
      if (open === "s:author") {
        inAuthor = true;
        authors.push("");
      } else if (close === "s:author") inAuthor = false;
      else if (inAuthor && text) authors[authors.length - 1] += text;
      else if (open === "s:comment") {
        comment = { cell: attributes.ref, author: authors[Number(attributes.authorId)] ?? "", content: new RichText() };
      } else if (close === "s:comment") {
        yield `[comment ${comment.cell}] ${comment.author}: ${comment.content.text}`;
        comment = undefined;
      } else comment?.content.add(event);
    }
  }
}
