import { Book } from "../src/excel-old-book.js";
import { sheetLines } from "../src/excel-old-sheet.js";
import { sayNearRows } from "../src/excel-references.js";
import { section } from "../src/office.js";
import { isOle, Ole, olePropertyLines } from "../src/ole.js";
import { listStreams } from "../src/parts.js";
import { say } from "../src/phrase.js";

const STREAMS = ["Workbook", "Book"];
const KINDS = { 1: "macros", 2: "chart", 6: "code" };
// Charts have no cells, and code is in other streams.
const KINDS_WITH_CELLS = [0, 1];
const STATES = { 1: "hidden", 2: "veryHidden" };

export default {
  id: "excel-old",
  title: "Excel 97 to 2003",
  extensions: ["xls", "xlt"],

  matches: (file) => isOle(file) && findStream(new Ole(file.bytes)) !== undefined,

  lines: (file) => bookLines(file, sayNearRows),
  linesInPlace: (file) => bookLines(file, (formula) => formula),
};

function* bookLines({ bytes }, showRows) {
  const ole = new Ole(bytes);
  const book = new Book(ole.read(findStream(ole)));
  let first = true;
  for (const sheet of book.sheets) {
    if (!first) yield "";
    first = false;
    const notes = [KINDS[sheet.kind], STATES[sheet.state]].filter(Boolean);
    yield `== Sheet: ${sheet.name}${notes.length > 0 ? ` (${notes.join(", ")})` : ""}`;
    if (KINDS_WITH_CELLS.includes(sheet.kind)) yield* sheetLines(book, sheet.start, showRows);
  }
  yield* section("Names", book.nameLines());
  if (book.isLocked) yield* section("Protection", [say`Locked: ${say`the list of sheets`}`]);
  yield* olePropertyLines(ole);
  yield* listStreams(ole);
}

const findStream = (ole) => STREAMS.find((name) => ole.has(name));
