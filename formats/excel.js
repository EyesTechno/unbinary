import { chartLines } from "../src/excel-charts.js";
import { commentLines, readPeople } from "../src/excel-comments.js";
import { sayNearRows } from "../src/excel-references.js";
import { tableLines } from "../src/excel-rules.js";
import { workbookLocks } from "../src/excel-settings.js";
import { shapeLines } from "../src/excel-shapes.js";
import { sheetLines } from "../src/excel-sheet.js";
import { Styles } from "../src/excel-styles.js";
import { RichText } from "../src/excel-text.js";
import { findMainPart, isTrue, propertyLines, readOfficeXml, relationships, section } from "../src/office.js";
import { listOfficeParts } from "../src/parts.js";
import { say } from "../src/phrase.js";

const KINDS = {
  chartsheet: "chart",
  dialogsheet: "dialog",
  xlMacrosheet: "macros",
  xlIntlMacrosheet: "macros",
};

// The names that Excel gives to the cells of filters, such as "_xlnm._FilterDatabase" and "Z_56D3709D_.wvu.FilterData".
// The filters of the sheets are shown on their own.
const OWN_NAMES = /^_xlnm\._FilterDatabase$|\.wvu\.\w+$/;

export default {
  id: "excel",
  title: "Excel",
  extensions: ["xlsx", "xlsm", "xltx", "xltm"],

  matches: (file) => findMainPart(file, "s:workbook") !== undefined,

  lines: (file) => bookLines(file, sayNearRows),
  linesInPlace: (file) => bookLines(file, (formula) => formula),
};

function* bookLines(file, showRows) {
  const { zip } = file;
  const main = findMainPart(file, "s:workbook");
  const links = relationships(zip, main);
  const partOf = (type) => links.find((link) => link.type === type && link.part && zip.has(link.part))?.part;
  const { sheets, names, locks, date1904 } = readWorkbook(zip, main);
  const book = {
    zip,
    date1904,
    strings: readStrings(zip, partOf("sharedStrings")),
    styles: new Styles(zip, partOf("styles")),
    showRows,
  };
  const people = readPeople(zip, partOf("person"));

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
    yield* tableLines(zip, link.part);
    yield* commentLines(zip, link.part, people);
    yield* shapeLines(zip, link.part);
    yield* chartLines(zip, link.part, name);
  }
  yield* section("Names", names);
  yield* section("Protection", locks);
  yield* section("Normal format", book.styles.normal ? [book.styles.normal] : []);
  yield* propertyLines(zip);
  yield* listOfficeParts(zip);
}

// What each element says about the whole workbook.
const SETTINGS = {
  "s:workbookPr": (book, { date1904 }) => {
    book.date1904 = isTrue(date1904);
  },
  "s:workbookProtection": (book, attributes) => {
    book.locks = workbookLocks(attributes);
  },
  "s:sheet": (book, { name, state = "visible", "r:id": id }) => {
    book.sheets.push({ name, state, id });
  },
};

function readWorkbook(zip, part) {
  const book = { sheets: [], names: [], locks: [], date1904: false };
  let name;
  for (const { open, close, attributes, text } of readOfficeXml(zip, part)) {
    if (Object.hasOwn(SETTINGS, open)) SETTINGS[open](book, attributes);
    else if (open === "s:definedName") {
      name = { label: attributes.name, sheet: attributes.localSheetId, formula: "" };
    } else if (close === "s:definedName") {
      const sheet = name.sheet === undefined ? "" : ` (${book.sheets[name.sheet]?.name ?? name.sheet})`;
      if (!OWN_NAMES.test(name.label)) book.names.push(`${name.label}${sheet}: ${name.formula}`);
      name = undefined;
    } else if (text && name) name.formula += text;
  }
  return book;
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
