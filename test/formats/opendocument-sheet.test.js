import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, makeZip } from "../helpers.js";

const NAMESPACES = ["office", "text", "table", "style", "chart"]
  .map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`)
  .concat('xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:dc="http://purl.org/dc/elements/1.1/"')
  .concat(
    'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"',
  )
  .concat('xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"')
  .join(" ");
const STYLES =
  '<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>';
const makeSheets = (content, parts = {}) =>
  makeZip({
    mimetype: "application/vnd.oasis.opendocument.spreadsheet",
    "content.xml": `<office:document-content ${NAMESPACES}><office:automatic-styles>${STYLES}</office:automatic-styles>
      <office:body><office:spreadsheet>${content}</office:spreadsheet></office:body></office:document-content>`,
    ...parts,
  });
const makeSheet = (rows, parts) => makeSheets(`<table:table table:name="Budget">${rows}</table:table>`, parts);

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

test("does not show the last digits of a long result, which change when it is calculated again", async (t) => {
  const result = (value) => number(value, 'table:formula="of:=1/[.A1]"');
  const linesOf = (...values) => contentOf(t, makeSheet(row(values.map(result).join(""))));
  assert.deepEqual(await linesOf("0.322580645161291", "123456789012.34", "12345678901234567"), [
    "== Sheet: Budget",
    "A: =1/A[row] -> 0.3225806451613 | B: =1/A[row] -> 123456789012.34 | C: =1/A[row] -> 12345678901234567",
  ]);
  assert.deepEqual(await linesOf("0.322580645161291"), await linesOf("0.32258064516129"));
  assert.deepEqual(await contentOf(t, makeSheet(row(number("0.322580645161291")))), [
    "== Sheet: Budget",
    "A: 0.322580645161291",
  ]);
});

test("shows formulas with their last value", async (t) => {
  const formula = `of:=SUM([.A1:.B$2];[$&apos;My .x&apos;.C3])&amp;"[.A1]"`;
  const cells =
    number("3", `table:formula='${formula}'`) + cell('table:formula="of:={1;2}" table:number-matrix-rows-spanned="1"');
  assert.deepEqual(await contentOf(t, makeSheet(row(cells))), [
    "== Sheet: Budget",
    `A: =SUM(A[row]:B$2;$'My .x'.C3)&"[.A1]" -> 3 | B: {={1;2}}`,
  ]);
});

test("says the rows next to a formula from its own one, except in a row that is there several times", async (t) => {
  const formula = (text) => number("3", `table:formula="of:=${text}"`);
  const start = row(text("a"), 'table:number-rows-repeated="9"');
  const rows =
    row(formula("[.A10]+[.A9]+[$Costs.A10:.B10]")) + row(formula("[.A10]"), 'table:number-rows-repeated="2"');
  assert.deepEqual((await contentOf(t, makeSheet(start + rows))).slice(10), [
    "A: =A[row]+A[row-1]+$Costs.A10:B10 -> 3",
    "A: =A10 -> 3",
    "A: =A10 -> 3",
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

test("shows the sheets of OpenOffice 1, from before OpenDocument", async (t) => {
  const names = ["office", "text", "table", "style"].map(
    (name) => `xmlns:${name}="http://openoffice.org/2000/${name}"`,
  );
  const makeOld = (kind) =>
    makeZip({
      mimetype: "application/vnd.sun.xml.calc",
      "content.xml": `<?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE office:document-content PUBLIC "-//OpenOffice.org//DTD OfficeDocument 1.0//EN" "office.dtd">
        <office:document-content ${names.join(" ")} office:class="${kind}"><office:automatic-styles>
          <style:style style:name="ta2" style:family="table"><style:properties table:display="false"/></style:style>
        </office:automatic-styles><office:body>
          <table:table table:name="Budget">
            ${row(cell('table:value-type="string"', "<text:p>Rent</text:p>") + cell('table:value-type="float" table:value="500"'))}
            ${row(cell("", '<office:annotation office:author="Ann"><text:p>Why?</text:p></office:annotation>') + cell('table:value-type="date" table:date-value="2004-01-31"'))}
            ${row(cell('table:value-type="float" table:formula="=SUM([.B1:.B2])" table:value="2"'))}
          </table:table>
          <table:table table:name="Old" table:style-name="ta2">${row(cell('table:value-type="boolean" table:boolean-value="true"'))}</table:table>
        </office:body></office:document-content>`,
    });
  assert.deepEqual(await contentOf(t, makeOld("spreadsheet")), [
    "== Sheet: Budget",
    "A: Rent | B: 500",
    "B: 2004-01-31",
    "A: =SUM(B1:B[row-1]) -> 2",
    "[comment A2] Ann: Why?",
    "",
    "== Sheet: Old (hidden)",
    "A: TRUE",
  ]);
  // The other documents of OpenOffice 1 only have their parts.
  assert.equal((await contentOf(t, makeOld("text")))[0], "== Parts");
});

const chartStyle = (name, properties) =>
  `<style:style style:name="${name}"><style:chart-properties ${properties}/></style:style>`;
const chartXml = (kind, styles, content) =>
  `<office:document-content ${NAMESPACES}><office:automatic-styles>${styles}</office:automatic-styles>
    <office:body><office:chart><chart:chart chart:class="chart:${kind}">${content}</chart:chart></office:chart></office:body></office:document-content>`;
const plotArea = (content, style = "") => `<chart:plot-area chart:style-name="${style}">${content}</chart:plot-area>`;
const chartAxis = (letter, content = "", attributes = "") =>
  `<chart:axis chart:dimension="${letter}" ${attributes}>${content}</chart:axis>`;
const chartTitle = (value) => `<chart:title><text:p>${value}</text:p></chart:title>`;
const chartSeries = (values, attributes = "", content = "") =>
  `<chart:series chart:values-cell-range-address="${values}" ${attributes}>${content}</chart:series>`;
const object = (name) =>
  `<draw:frame><draw:object xlink:href="./${name}"/><draw:image xlink:href="./Pictures/${name}"/></draw:frame>`;

test("shows the title, the series and the axes of charts, with the same words as in Excel", async (t) => {
  const styles =
    chartStyle("plot", 'chart:vertical="true" chart:stacked="true"') +
    chartStyle("y", 'chart:minimum="0" chart:maximum="100" chart:logarithmic="true" chart:reverse-direction="true"');
  const names = '<chart:categories table:cell-range-address="Budget.A2:Budget.A9"/>';
  const copy = `<table:table>${row(cell("", "<text:p>Cost</text:p><draw:g><svg:desc>Budget.B1:Budget.B1</svg:desc></draw:g>"))}</table:table>`;
  const chart = chartXml(
    "bar",
    styles,
    chartTitle("Costs") +
      plotArea(
        chartAxis("x", chartTitle("Team") + names) +
          chartAxis("y", chartTitle("Euros"), 'chart:style-name="y"') +
          chartSeries("Budget.B2:Budget.B9", 'chart:label-cell-address="Budget.B1:Budget.B1"') +
          chartSeries("$'My data'.$C$2:.$C$9", 'chart:class="chart:line" chart:attached-axis="secondary-y"'),
        "plot",
      ) +
      copy,
  );
  const shapes = `<table:shapes>${object("Object 1")}${object("Formula")}${object("Object 1")}</table:shapes>`;
  const parts = { "Object 1/content.xml": chart, "Formula/content.xml": "<math/>" };
  assert.deepEqual(await contentOf(t, makeSheet(shapes + row(number("1")), parts)), [
    "== Sheet: Budget",
    "A: 1",
    "[chart] Costs",
    "[series B2:B9 by A2:A9] Cost (bar, horizontal, stacked)",
    "[series 'My data'.C2:C9 by A2:A9] (no name) (line, horizontal, stacked, second y axis)",
    "[x axis] Team",
    "[y axis] Euros, from 0 to 100, logarithmic, reversed",
  ]);
});

test("shows the values of a chart that has its own, and the ranges of the x axis and the sizes", async (t) => {
  const own = `<table:table table:name="local-table">
    ${row(cell("") + text("Share"))}${row(text("Rent") + number("5"))}${row(text("Water") + number("6"))}</table:table>`;
  const categories = '<chart:categories table:cell-range-address="local-table.$A$2:.$A$3"/>';
  const label = 'chart:label-cell-address="local-table.$B$1"';
  const pie = chartXml(
    "circle",
    "",
    plotArea(chartAxis("x", categories + chartTitle("x")) + chartSeries("local-table.$B$2:.$B$3", label)) + own,
  );
  const domain = (range) => `<chart:domain table:cell-range-address="${range}"/>`;
  const bubbles = chartXml(
    "bubble",
    "",
    plotArea(
      chartSeries("Budget.C2:Budget.C9", "", domain("Budget.B2:Budget.B9") + domain("Budget.A2:Budget.A9")) +
        chartSeries("Budget.E2:Budget.E9", "", domain("Budget.D2:Budget.D9")),
    ),
  );
  const cells = row(cell("", object("Object 1") + object("Object 2") + object("Object 3")));
  const parts = {
    "Object 1/content.xml": pie,
    "Object 2/content.xml": bubbles,
    "Object 3/content.xml": "<broken",
  };
  assert.deepEqual(await contentOf(t, makeSheet(cells, parts)), [
    "== Sheet: Budget",
    "[chart]",
    "[series] Share (pie): Rent = 5 | Water = 6",
    "[chart]",
    "[series B2:B9 by A2:A9, sizes C2:C9] (no name) (bubble)",
    "[series D2:D9 by A2:A9, sizes E2:E9] (no name) (bubble)",
    "[chart] (not shown: its XML is damaged)",
  ]);
});
