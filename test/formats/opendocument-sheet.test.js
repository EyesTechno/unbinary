import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, makeZip } from "../helpers.js";

const NAMESPACES = ["office", "text", "table", "style"]
  .map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`)
  .concat('xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"')
  .concat('xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"')
  .join(" ");
const STYLES =
  '<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>';
const makeSheets = (content) =>
  makeZip({
    mimetype: "application/vnd.oasis.opendocument.spreadsheet",
    "content.xml": `<office:document-content ${NAMESPACES}><office:automatic-styles>${STYLES}</office:automatic-styles>
      <office:body><office:spreadsheet>${content}</office:spreadsheet></office:body></office:document-content>`,
  });
const makeSheet = (rows) => makeSheets(`<table:table table:name="Budget">${rows}</table:table>`);

const row = (cells, attributes = "") => `<table:table-row ${attributes}>${cells}</table:table-row>`;
const cell = (attributes, content = "") => `<table:table-cell ${attributes}>${content}</table:table-cell>`;
const text = (value) => cell('office:value-type="string"', `<text:p>${value}</text:p>`);
const number = (value, attributes = "") =>
  cell(`office:value-type="float" office:value="${value}" ${attributes}`, "<text:p>shown</text:p>");

test("shows a row in each line, with its columns and the empty rows", async (t) => {
  const rows = `<table:table-header-rows>${row(text("Rent") + cell('table:number-columns-repeated="2"') + number("0.10"))}</table:table-header-rows>
    ${row(cell(""), 'table:number-rows-repeated="3"')}
    ${row(number("7", 'table:number-columns-repeated="2"') + text("12") + text("a</text:p><text:p>b"), 'table:number-rows-repeated="2"')}
    ${row(cell('table:number-columns-repeated="16384"'), 'table:number-rows-repeated="1048570"')}`;
  const line = 'A: 7 | B: 7 | C: "12" | D: a\\nb';
  assert.deepEqual(await contentOf(t, makeSheet(rows)), [
    "== Sheet: Budget",
    "A: Rent | D: 0.1",
    "(3 empty rows)",
    line,
    line,
  ]);
});

test("shows what is repeated many times only once", async (t) => {
  const rows = row(
    number("1", 'table:number-columns-repeated="5000"') + text("end"),
    'table:number-rows-repeated="1000000"',
  );
  assert.deepEqual(await contentOf(t, makeSheet(rows)), [
    "== Sheet: Budget",
    "A: 1 (5000 times) | GJI: end (1000000 times)",
  ]);
});

test("shows the value of each type, and not how the program writes it", async (t) => {
  const cells = [
    'office:value-type="percentage" office:value="0.21"',
    'office:value-type="currency" office:currency="EUR" office:value="5"',
    'office:value-type="date" office:date-value="2024-01-31"',
    'office:value-type="date" office:date-value="2024-01-31T12:30:00.500000000"',
    'office:value-type="time" office:time-value="PT36H05M30S"',
    'office:value-type="boolean" office:boolean-value="true"',
    'office:value-type="string" office:string-value="" calcext:value-type="error"',
  ].map((attributes) => cell(attributes, "<text:p>#N/A</text:p>"));
  assert.deepEqual(await contentOf(t, makeSheet(row(cells.join("")))), [
    "== Sheet: Budget",
    "A: 0.21 | B: 5 | C: 2024-01-31 | D: 2024-01-31 12:30:00.5 | E: 36:05:30 | F: TRUE | G: #N/A",
  ]);
});

test("shows all the digits of whole numbers and 15 of decimals", async (t) => {
  assert.deepEqual(await contentOf(t, makeSheet(row(number("12345678901234567890") + number("303.40749999999997")))), [
    "== Sheet: Budget",
    "A: 12345678901234567890 | B: 303.4075",
  ]);
});

test("shows formulas with their last value", async (t) => {
  const formula = `of:=SUM([.A1:.B$2];[$&apos;My .x&apos;.C3])&amp;"[.A1]"`;
  const cells =
    number("3", `table:formula='${formula}'`) + cell('table:formula="of:={1;2}" table:number-matrix-rows-spanned="1"');
  assert.deepEqual(await contentOf(t, makeSheet(row(cells))), [
    "== Sheet: Budget",
    `A: =SUM(A1:B$2;$'My .x'.C3)&"[.A1]" -> 3 | B: {={1;2}}`,
  ]);
});

test("shows merged cells, and hidden rows and columns", async (t) => {
  const columns = `<table:table-column table:number-columns-repeated="2"/>
    <table:table-column-group><table:table-column table:visibility="collapse" table:number-columns-repeated="2"/></table:table-column-group>
    <table:table-column table:visibility="visible"/><table:table-column table:visibility="collapse"/>`;
  const merged = cell('table:number-columns-spanned="2" table:number-rows-spanned="3"', "<text:p>Total</text:p>");
  const covered = '<table:covered-table-cell table:number-columns-repeated="2"/>';
  const rows = [
    row(text("a") + merged + "<table:covered-table-cell/>"),
    row(text("b") + covered, 'table:visibility="collapse"'),
    row(text("c") + covered, 'table:visibility="filter"'),
    row(cell('table:number-columns-spanned="1"'), 'table:number-rows-repeated="2"'),
    row(cell(""), 'table:visibility="collapse" table:number-rows-repeated="5000"'),
  ];
  assert.deepEqual(await contentOf(t, makeSheet(columns + rows.join(""))), [
    "== Sheet: Budget",
    "A: a | B: Total",
    "A: b",
    "A: c",
    "[merged] B1:C3",
    "[hidden] C:D F:F 2:3 6:5005",
  ]);
});

test("shows hidden sheets, names and comments, and the text of shapes", async (t) => {
  const comment =
    "<office:annotation><dc:creator>Ann</dc:creator><dc:date>2024</dc:date><text:p>Ann:</text:p><text:p>Check</text:p><text:p>it</text:p></office:annotation>";
  const names = (list) => `<table:named-expressions>${list}</table:named-expressions>`;
  const local = names('<table:named-range table:name="Area" table:cell-range-address="$B.$A$1:.$B$2"/>');
  const first = `<table:shapes><draw:g><draw:rect><text:p>Do not</text:p><text:p>edit</text:p></draw:rect></draw:g><draw:rect><text:p/></draw:rect></table:shapes>${row(cell("") + cell("", `${comment}<draw:frame><draw:text-box><text:p>Draft</text:p></draw:text-box></draw:frame>`))}`;
  const file = makeSheets(`<table:table table:name="A">${first}</table:table>
    <table:table table:name="B" table:style-name="ta2">${row(number("1"))}${local}</table:table>
    ${names('<table:named-expression table:name="Tax" table:expression="of:=[.A1]*2"/>')}`);
  assert.deepEqual(await contentOf(t, file), [
    "== Sheet: A",
    "[comment B1] Ann: Check\\nit",
    "[shape] Do not<br>edit",
    "[shape] Draft",
    "",
    "== Sheet: B (hidden)",
    "A: 1",
    "",
    "== Names",
    "Area (B): $B.$A$1:$B$2",
    "Tax: =A1*2",
  ]);
});
