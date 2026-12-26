import { tableLines } from "../src/excel-rules.js";
import { workbookLocks } from "../src/excel-settings.js";
import { sheetLines } from "../src/excel-sheet.js";
import { Styles } from "../src/excel-styles.js";
import { RichText } from "../src/excel-text.js";
import {
  findMainPart,
  isTrue,
  listParts,
  propertyLines,
  readOfficeXml,
  relationships,
  section,
} from "../src/office.js";
import { say } from "../src/phrase.js";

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
    const { sheets, names, locks, date1904 } = readWorkbook(zip, main);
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
      yield* tableLines(zip, link.part);
      yield* commentLines(zip, link.part);
    }
    yield* section("Names", names);
    yield* section("Protection", locks);
    yield* section("Normal format", book.styles.normal ? [book.styles.normal] : []);
    yield* propertyLines(zip);
    yield* listParts(zip);
  },
};

function readWorkbook(zip, part) {
  const sheets = [];
  const names = [];
  let locks = [];
  let date1904 = false;
  let name;
  for (const { open, close, attributes, text } of readOfficeXml(zip, part)) {
    if (open === "s:workbookPr") date1904 = isTrue(attributes.date1904);
    else if (open === "s:workbookProtection") locks = workbookLocks(attributes);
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
  return { sheets, names, locks, date1904 };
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
        yield say`[comment ${comment.cell}] ${comment.author}: ${comment.content.text}`;
        comment = undefined;
      } else comment?.content.add(event);
    }
  }
}
