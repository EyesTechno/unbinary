import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeZip, relationshipsXml } from "../helpers.js";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
const xml = (root, content, main = MAIN) => `<${root} xmlns="${main}" xmlns:r="${REL}">${content}</${root}>`;

function makeExcel(
  rows,
  {
    before = "",
    after = "",
    workbook = "",
    strings = "",
    styles = "",
    links = {},
    parts = {},
    sheet = "worksheet",
  } = {},
) {
  return makeZip({
    "_rels/.rels": relationshipsXml({ rId1: ["officeDocument", "/xl/workbook.xml"] }),
    "xl/workbook.xml": xml("workbook", workbook || '<sheets><sheet name="Budget" r:id="rId1"/></sheets>'),
    "xl/_rels/workbook.xml.rels": relationshipsXml({
      rId1: [sheet, "worksheets/sheet1.xml"],
      rId2: ["sharedStrings", "sharedStrings.xml"],
      rId3: ["styles", "styles.xml"],
      ...links,
    }),
    "xl/sharedStrings.xml": xml("sst", strings),
    "xl/styles.xml": xml("styleSheet", styles),
    "xl/worksheets/sheet1.xml": xml("worksheet", `${before}<sheetData>${rows}</sheetData>${after}`),
    ...parts,
  });
}

const number = (ref, value, style = 0) => `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
const formula = (ref, text, attributes = "") => `<c r="${ref}"><f ${attributes}>${text}</f></c>`;

test("shows a row in each line, with its columns and the empty rows", async (t) => {
  const strings = "<si><t>Rent</t></si><si><r><t>Of</t></r><r><t>fice</t></r><rPh><t>no</t></rPh></si>";
  const rows = `<row r="2"><c r="A2" t="s"><v>0</v></c>${number("C2", "0.10000000000000001")}<c r="D2" s="1"/></row>
    <row r="3"/><row r="5"><c r="A5" t="s"><v>1</v></c><c t="b"><v>1</v></c><c t="e"><v>#N/A</v></c></row>`;
  assert.deepEqual(await contentOf(t, makeExcel(rows, { strings })), [
    "== Sheet: Budget",
    "(1 empty row)",
    "A: Rent | C: 0.1",
    "(2 empty rows)",
    "A: Office | B: TRUE | C: #N/A",
  ]);
});

test("shows all the digits of long whole numbers", async (t) => {
  const values = ["12345678901234567890", "-9007199254740993", "9007199254740991", "1.2345678901234567E+19"];
  const cells = values.map((value) => `<c><v>${value}</v></c>`).join("");
  assert.deepEqual(await contentOf(t, makeExcel(`<row>${cells}</row>`)), [
    "== Sheet: Budget",
    "A: 12345678901234567890 | B: -9007199254740993 | C: 9007199254740991 | D: 12345678901234567000",
  ]);
});

test("shows decimals with the 15 digits of Excel, without the noise of a calculation", async (t) => {
  const values = ["0.30000000000000004", "303.40749999999997", "1.0000000000000002E-2", "123456789012.34", "1E-20"];
  const cells = values.map((value) => `<c><f>A9</f><v>${value}</v></c>`).join("");
  assert.deepEqual(await contentOf(t, makeExcel(`<row>${cells}</row>`)), [
    "== Sheet: Budget",
    "A: =A9 -> 0.3 | B: =A9 -> 303.4075 | C: =A9 -> 0.01 | D: =A9 -> 123456789012.34 | E: =A9 -> 1e-20",
  ]);
});

test("puts text in quotes when it looks like something else", async (t) => {
  const text = (value) => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
  const values = ["12", "TRUE", "=1", "2024-01-31", " a", "a b", "a_x000D_b", "a\nb"];
  assert.deepEqual(await contentOf(t, makeExcel(`<row>${values.map(text).join("")}</row>`)), [
    "== Sheet: Budget",
    'A: "12" | B: "TRUE" | C: "=1" | D: "2024-01-31" | E: " a" | F: a b | G: a\\rb | H: a\\nb',
  ]);
});

test("shows formulas with their last value", async (t) => {
  const rows = `<row r="1"><c r="A1"><f>SUM(B1:B2)</f><v>3</v></c>${formula("B1", "1+1", 't="array" ref="B1"')}</row>`;
  assert.deepEqual(await contentOf(t, makeExcel(rows)), ["== Sheet: Budget", "A: =SUM(B[row]:B2) -> 3 | B: {=1+1}"]);
});

test("shows an error that somebody typed as Excel, also if LibreOffice saved it as a formula", async (t) => {
  const cell = (text, value) => `<c t="e"><f>${text}</f><v>${value}</v></c>`;
  const rows = `<row>${cell("#N/A", "#N/A")}${cell("NA()", "#N/A")}${cell("#REF!", "#N/A")}</row>`;
  // The others are formulas that give an error.
  assert.deepEqual(await contentOf(t, makeExcel(rows)), [
    "== Sheet: Budget",
    "A: #N/A | B: =NA() -> #N/A | C: =#REF! -> #N/A",
  ]);
});

test("moves the references of shared formulas", async (t) => {
  const text = `A1+$A$1+A$1+LOG10(A1)&amp;"A1"&amp;'A1 b'!B2&amp;T[A1]&amp;x.A1&amp;A:B&amp;$A:B&amp;1:2&amp;A1_x&amp;XFD1`;
  const rows = `<row r="1">${formula("C1", text, 't="shared" si="0"')}</row>
    <row r="2">${formula("D2", "", 't="shared" si="0"')}</row><row r="3">${formula("D3", "", 't="shared" si="9"')}</row>`;
  assert.deepEqual((await contentOf(t, makeExcel(rows))).slice(2), [
    `D: =B[row]+$A$1+B$1+LOG10(B[row])&"A1"&'A1 b'!C3&T[A1]&x.A1&B:C&$A:C&2:3&A1_x&A[row]`,
    "D: =?",
  ]);
});

// A price list with these rows, where the formulas are as Excel leaves them.
function makeInvoice(products, { totalFrom = 2 } = {}) {
  const start = `<row r="1">${number("A1", 21)}</row>`;
  const rows = products.map((price, index) => {
    const row = index + 2;
    const own = [
      number(`A${row}`, price),
      formula(`B${row}`, `A${row}*$A$1`),
      formula(`C${row}`, `C${row - 1}+B${row}`),
    ];
    return `<row r="${row}">${own.join("")}</row>`;
  });
  const last = products.length + 1;
  const total = `<row r="${last + 1}">${formula(`B${last + 1}`, `SUM(B${totalFrom}:B${last})`)}</row>`;
  return makeExcel(start + rows.join("") + total);
}

test("only shows the new row if the formulas below follow it", async (t) => {
  const prices = [10, 20, 30, 40, 50];
  const before = await contentOf(t, makeInvoice(prices));
  assert.deepEqual(before.slice(3), [
    ...prices.slice(1).map((price) => `A: ${price} | B: =A[row]*$A$1 | C: =C[row-1]+B[row]`),
    "B: =SUM(B2:B[row-1])",
  ]);
  const after = await contentOf(t, makeInvoice(prices.toSpliced(3, 0, 35)));
  assert.deepEqual(after, before.toSpliced(5, 0, "A: 35 | B: =A[row]*$A$1 | C: =C[row-1]+B[row]"));
  // A total that leaves out a row is another one.
  assert.equal((await contentOf(t, makeInvoice(prices, { totalFrom: 3 }))).at(-1), "B: =SUM(B3:B[row-1])");
});

test("does not say the row of a cell that does not move with the formula", async (t) => {
  const formulaOf = async (row, text) => {
    const lines = await contentOf(t, makeExcel(`<row r="${row}">${formula(`B${row}`, text)}</row>`));
    return lines.at(-1);
  };
  // Another sheet, a text, a name, a table and whole columns.
  const others = `Costs!A20+Costs!A20:B20+'A 20'!A20&amp;"A20"&amp;A20_x&amp;x.A20&amp;T[A20]&amp;A:A&amp;$A$20&amp;A$20`;
  assert.equal(await formulaOf(20, others), `B: =${others.replaceAll("&amp;", "&")}`);
  assert.equal(await formulaOf(30, "A17+A18+A42+A43"), "B: =A17+A[row-12]+A[row+12]+A43");
  assert.equal(await formulaOf(6, "A3+A4"), "B: =A3+A[row-2]");
});

test("reads the formula that Google Sheets saves inside a text", async (t) => {
  const text = `IFERROR(__xludf.DUMMYFUNCTION("TRANSLATE(A20, ""en"", ""A20"")"),"A20")`;
  const lines = await contentOf(t, makeExcel(`<row r="20">${formula("B20", text)}</row>`));
  assert.equal(lines.at(-1), `B: =IFERROR(__xludf.DUMMYFUNCTION("TRANSLATE(A[row], ""en"", ""A20"")"),"A20")`);
});

test("shows dates and times instead of their numbers", async (t) => {
  const formats = [14, 22, 20, 46, 170, 171, 172].map((id) => `<xf numFmtId="${id}"/>`).join("");
  const styles = `<numFmts><numFmt numFmtId="170" formatCode="[$-409]d\\-mmm;@"/><numFmt numFmtId="171" formatCode="0.0&quot;days&quot;"/>
    <numFmt numFmtId="172" formatCode="[Red]#,##0"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs>${formats}</cellXfs>`;
  const values = [45322, 45322.5, 0.25, 1.5, 59, 60, 61, 5, 5].map((value, index) =>
    number(`${"ABCDEFGHI"[index]}1`, value, [0, 1, 2, 3, 4, 4, 4, 5, 6][index]),
  );
  const row = `<row r="1">${values.join("")}${number("J1", -1, 0)}</row>`;
  assert.deepEqual((await contentOf(t, makeExcel(row, { styles }))).slice(0, 2), [
    "== Sheet: Budget",
    "A: 2024-01-31 | B: 2024-01-31 12:00:00 | C: 06:00:00 | D: 36:00:00 | E: 1900-02-28 | F: 1900-02-29 | G: 1900-03-01 | H: 5 | I: 5 | J: -1",
  ]);
  const workbook = '<workbookPr date1904="1"/><sheets><sheet name="Mac" r:id="rId1"/></sheets>';
  const mac = await contentOf(t, makeExcel(`<row>${number("A1", 1, 0)}</row>`, { styles, workbook }));
  assert.deepEqual(mac.slice(0, 2), ["== Sheet: Mac", "A: 1904-01-02"]);
});

test("shows comments with replies, and not the copy for old versions of Excel", async (t) => {
  const threads = `<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">
    <threadedComment ref="B2" dT="2024-05-01T10:00:00.00" personId="{P1}" id="{C1}"><text>Is this right?</text></threadedComment>
    <threadedComment ref="B2" personId="{P2}" id="{C2}" parentId="{C1}"><text>Yes &amp; checked</text><mentions/></threadedComment>
  </ThreadedComments>`;
  const people = `<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">
    <person displayName="Ann" id="{P1}" userId="1" providerId="AD"/><person displayName="Ben" id="{P2}"/></personList>`;
  const copy =
    "[Threaded comment]\n\nYour version of Excel allows you to read this threaded comment.\n\nComment:\n    Is this right?";
  const note = (cell, author, text) =>
    `<comment ref="${cell}" authorId="${author}"><text><t>${text}</t></text></comment>`;
  // The one of A3 has no thread, so its text is all that there is.
  const notes = `<authors><author>tc={C1}</author><author>Ann</author></authors>
    <commentList>${note("A1", 1, "A note")}${note("B2", 0, copy)}${note("A3", 0, "Lost")}</commentList>`;
  const parts = {
    "xl/persons/person.xml": people,
    "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({
      rId1: ["comments", "../comments1.xml"],
      rId2: ["threadedComment", "../threadedComments/threadedComment1.xml"],
    }),
    "xl/comments1.xml": xml("comments", notes),
    "xl/threadedComments/threadedComment1.xml": threads,
  };
  const links = { rId9: ["person", "persons/person.xml"] };
  const lines = await contentOf(t, makeExcel(`<row>${number("A1", 1)}</row>`, { links, parts }));
  assert.deepEqual(lines.slice(2), [
    "[comment A1] Ann: A note",
    "[comment A3] tc={C1}: Lost",
    "[comment B2] Ann: Is this right?",
    "[comment B2] Ben: Yes & checked",
  ]);
});

test("shows the author of a note once, although Excel writes it in the text too", async (t) => {
  const note = (cell, text) => `<comment ref="${cell}" authorId="0"><text><r><t>${text}</t></r></text></comment>`;
  const notes = `<authors><author>Ann</author></authors>
    <commentList>${note("A1", "Ann:</t></r><r><t>\nCheck")}${note("A2", "Ann: no")}${note("A3", "Ben:\nYes")}</commentList>`;
  const parts = {
    "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["comments", "../comments1.xml"] }),
    "xl/comments1.xml": xml("comments", notes),
  };
  const lines = await contentOf(t, makeExcel("", { parts }));
  assert.deepEqual(lines.slice(1), [
    "[comment A1] Ann: Check",
    "[comment A2] Ann: Ann: no",
    "[comment A3] Ann: Ben:\\nYes",
  ]);
});

test("shows hidden sheets, names and comments", async (t) => {
  const workbook = `<sheets><sheet name="A" r:id="rId1" state="veryHidden"/><sheet name="Gone" r:id="rId9"/></sheets>
    <definedNames><definedName name="Tax">0.21</definedName><definedName name="Area" localSheetId="0">A!$A$1</definedName></definedNames>`;
  const comments =
    '<authors><author>Ann</author></authors><commentList><comment ref="B2" authorId="0"><text><t>Check</t></text></comment></commentList>';
  const parts = {
    "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["comments", "../comments1.xml"] }),
    "xl/comments1.xml": xml("comments", comments),
  };
  assert.deepEqual(await contentOf(t, makeExcel(`<row>${number("A1", 1)}</row>`, { workbook, parts })), [
    "== Sheet: A (veryHidden)",
    "A: 1",
    "[comment B2] Ann: Check",
    "",
    "== Sheet: Gone",
    "(its content is missing)",
    "",
    "== Names",
    "Tax: 0.21",
    "Area (A): A!$A$1",
  ]);
});

test("says when a sheet has macros of Excel 4", async (t) => {
  const file = makeExcel(`<row>${formula("A1", 'EXEC("x")')}</row>`, { sheet: "xlMacrosheet" });
  assert.deepEqual(await contentOf(t, file), ["== Sheet: Budget (macros)", 'A: =EXEC("x")']);
});

test("shows the number of a row that is out of order", async (t) => {
  const rows = `<row r="3">${number("A3", 3)}</row><row r="1">${number("A1", 1)}</row>`;
  assert.deepEqual((await contentOf(t, makeExcel(rows))).slice(1), ["(2 empty rows)", "A: 3", "(row 1)", "A: 1"]);
});

test("shows the formats of cells, rows and columns, and which are merged or hidden", async (t) => {
  const font = (content, name = "Calibri") =>
    `<font>${content}<sz val="11.0"/><color theme="1"/><name val="${name}"/></font>`;
  const line = '<left style="thin"><color rgb="FF000000"/></left><right style="thin"><color rgb="FF000000"/></right>';
  const styles = `<numFmts><numFmt numFmtId="164" formatCode="0.0"/></numFmts>
    <fonts>${font("")}${font("<b/>", "Arial")}</fonts>
    <fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills>
    <borders><border/><border>${line}<top style="medium"><color theme="4" tint="-0.249977111117893"/></top></border></borders>
    <cellXfs><xf numFmtId="0" fontId="0"/><xf numFmtId="10" fontId="1"/><xf fillId="1" borderId="1"/>
      <xf numFmtId="164"><alignment horizontal="center" wrapText="1"/><protection locked="0"/></xf><xf numFmtId="0" fontId="0"/></cellXfs>`;
  const cells = (row, ...list) =>
    `<row r="${row}">${list.map(([column, style]) => `<c r="${column}${row}" s="${style}"/>`).join("")}</row>`;
  const rows =
    cells(1, ["A", 1], ["B", 1], ["C", 2]) +
    cells(2, ["A", 1], ["B", 1], ["C", 4]) +
    cells(4, ["A", 1], ["B", 1]) +
    '<row r="5" s="2" customFormat="1" hidden="1"/><row r="6" s="2" customFormat="1" hidden="1"/><row r="7" s="2"/>';
  const before = '<cols><col min="4" max="5" style="3"/><col min="27" max="27" hidden="1"/></cols>';
  const after = '<mergeCells><mergeCell ref="B9:C9"/><mergeCell ref="A10:B11"/><mergeCell ref="A9:A10"/></mergeCells>';
  assert.deepEqual(await contentOf(t, makeExcel(rows, { styles, before, after })), [
    "== Sheet: Budget",
    "[format 5:6 C1] fill FFFF00, border left+right thin 000000, border top medium theme 4 tint -0.25",
    "[format D:E] number format 0.0, align center, wrap text, not locked",
    "[format A1:B2 A4:B4] number format 0.00%, font Arial, bold",
    "[merged] A9:A10 B9:C9 A10:B11",
    "[hidden] AA:AA 5:6",
    "",
    "== Normal format",
    "font Calibri, 11 pt, color theme 1",
  ]);
});

test("shows a letter inside a number format as LibreOffice does, whoever saved it", async (t) => {
  const formatOf = async (code, id = 164) => {
    const styles = `<numFmts><numFmt numFmtId="164" formatCode='${code}'/></numFmts>
      <cellXfs><xf/><xf numFmtId="${id}"/></cellXfs>`;
    const [, , line] = await contentOf(t, makeExcel(`<row>${number("A1", 1, 1)}</row>`, { styles }));
    return line.replace("[format A1] number format ", "");
  };
  assert.equal(await formatOf('0_-"-"??" kg";"x"'), String.raw`0_-\-??" kg";\x`);
  assert.equal(await formatOf(String.raw`0_-\-??" kg";\x`), String.raw`0_-\-??" kg";\x`);
  // A quote after one of these signs is only a quote.
  assert.equal(await formatOf(String.raw`0\"a"b"`), String.raw`0\"a\b`);
  // A format that the file does not explain only has its number.
  assert.equal(await formatOf("0", 170), "number 170");
});

test("a number format without a code is as none", async (t) => {
  const rule = '<cfRule type="expression" dxfId="0" priority="1"><formula>A1&gt;0</formula></cfRule>';
  const after = `<conditionalFormatting sqref="A1">${rule}</conditionalFormatting>`;
  const row = `<row>${number("A1", 1, 1)}${number("B1", 2, 2)}</row>`;
  for (const code of ['formatCode=""', ""]) {
    const styles = `<numFmts><numFmt numFmtId="164" ${code}/></numFmts><fonts><font/><font><b/></font></fonts>
      <cellXfs><xf/><xf numFmtId="164"/><xf numFmtId="164" fontId="1"/></cellXfs>
      <dxfs><dxf><font><i/></font><numFmt numFmtId="164" ${code}/></dxf></dxfs>`;
    const lines = await contentOf(t, makeExcel(row, { styles, after }));
    assert.deepEqual(lines.slice(2, 4), ["[format B1] bold", "[conditional A1] =A1>0: italic"]);
  }
});

test("shows the color of a number, so it is the same if another program saves the color", async (t) => {
  const formatsOf = async (first, second, more = "") => {
    const fill = (color) => `<fill><patternFill patternType="solid"><fgColor ${color}/></patternFill></fill>`;
    const styles = `<fills>${fill("")}${fill(first)}</fills><cellXfs><xf/><xf fillId="1"/></cellXfs>${more}`;
    const after = `<conditionalFormatting sqref="A1"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/>
      <cfvo type="max"/><color ${second}/></dataBar></cfRule></conditionalFormatting>`;
    return (await contentOf(t, makeExcel(`<row>${number("A1", 1, 1)}</row>`, { styles, after }))).slice(2, 4);
  };
  const byNumber = await formatsOf('indexed="40"', 'indexed="10"');
  assert.deepEqual(byNumber, ["[format A1] fill 00CCFF", "[conditional A1] bars min to max FF0000"]);
  assert.deepEqual(await formatsOf('rgb="FF00CCFF"', 'rgb="FFFF0000"'), byNumber);
  const own = '<colors><indexedColors><rgbColor rgb="00123456"/><rgbColor rgb="00ABCDEF"/></indexedColors></colors>';
  assert.deepEqual(await formatsOf('indexed="1"', 'indexed="0"', own), [
    "[format A1] fill ABCDEF",
    "[conditional A1] bars min to max 123456",
  ]);
  // The last numbers are the colors of the window, which each computer has.
  assert.equal((await formatsOf('indexed="2"', 'indexed="64"'))[1], "[conditional A1] bars min to max auto");
});

test("does not repeat the format of a column in its cells, unless one has another format", async (t) => {
  const styles = `<fonts><font/><font><b/></font><font><i/></font></fonts>
    <cellXfs><xf/><xf fontId="1"/><xf fontId="2"/></cellXfs>`;
  const before = '<cols><col min="2" max="3" style="1"/></cols>';
  // Each row has the styles of B and C.
  const formatsOf = async (...rows) => {
    const cells = rows.map((row) => `<row>${row.map((style) => `<c s="${style}"/>`).join("")}</row>`);
    return (await contentOf(t, makeExcel(cells.join(""), { styles, before }))).slice(1);
  };
  const bold = [0, 1, 1];
  assert.deepEqual(await formatsOf(bold, bold), ["[format B:C] bold"]);
  assert.deepEqual(await formatsOf(bold, bold, bold), ["[format B:C] bold"]);
  assert.deepEqual(await formatsOf(bold, [0, 1, 0], bold), ["[format B:C B1:C1 B2 B3:C3] bold"]);
  assert.deepEqual(await formatsOf(bold, [0, 1, 2]), ["[format B:C B1:C1 B2] bold", "[format C2] italic"]);
});

test("does not list all the ranges of a format when they are too many", async (t) => {
  const styles = '<fonts><font/><font><b/></font></fonts><cellXfs><xf/><xf fontId="1"/></cellXfs>';
  const rows = Array.from(
    { length: 60 },
    (_, index) => `<row r="${index * 2 + 1}"><c r="A${index * 2 + 1}" s="1"/></row>`,
  );
  const [, formats] = await contentOf(t, makeExcel(rows.join(""), { styles }));
  assert.match(formats, /^\[format A1 A3 .* A99 and 10 more\] bold$/);
});

test("does not take the filters and pages of the views that somebody saved for the ones of the sheet", async (t) => {
  const view = `<customSheetViews><customSheetView guid="{1}" filter="1"><pane ySplit="1" state="frozen"/><printOptions gridLines="1"/>
    <headerFooter><oddHeader>Ann</oddHeader></headerFooter><autoFilter ref="B1:B9"/></customSheetView></customSheetViews>`;
  const own = '<definedName name="Z_1A2B_.wvu.FilterData" localSheetId="0" hidden="1">Budget!$B$1:$B$9</definedName>';
  const filter = '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Budget!$A$1:$A$9</definedName>';
  const workbook = `<sheets><sheet name="Budget" r:id="rId1"/></sheets><definedNames>${own}${filter}</definedNames>`;
  const after = `<autoFilter ref="A1:A9"/>${view}`;
  assert.deepEqual(await contentOf(t, makeExcel("", { after, workbook })), ["== Sheet: Budget", "[filter A1:A9]"]);
});

test("shows filters, conditional formats, validation rules and tables", async (t) => {
  const styles = `<dxfs><dxf><font><b/></font><fill><patternFill><bgColor rgb="FFFF0000"/></patternFill></fill></dxf></dxfs>`;
  const rule = (attributes, content = "") => `<cfRule ${attributes}>${content}</cfRule>`;
  const scale =
    '<colorScale><cfvo type="min"/><cfvo type="percent" val="50"/><color rgb="FFFF0000"/><color theme="4"/></colorScale>';
  const after = `<autoFilter ref="A1:C9"/>
    <conditionalFormatting sqref="B9 B2:B3">
      ${rule('type="colorScale" priority="3"', scale)}
      ${rule('type="cellIs" operator="between" dxfId="0" priority="1" stopIfTrue="1"', "<formula>1</formula><formula>5</formula>")}
      ${rule('type="containsText" text="a" priority="4"', "<formula>x</formula>")}${rule('type="top10" rank="5" percent="1" priority="5"')}
    </conditionalFormatting>
    <dataValidations><dataValidation type="list" allowBlank="1" showErrorMessage="1" prompt="Pick_x000A_one" sqref="C2"><formula1>"a,b"</formula1></dataValidation>
      <dataValidation type="whole" operator="greaterThan" errorStyle="warning" showErrorMessage="1" sqref="D2"><formula1>5</formula1></dataValidation></dataValidations>
    <extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">
      <x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="expression" priority="2"><xm:f>Other!A1</xm:f>
        <x14:dxf><font><i/></font></x14:dxf></x14:cfRule><xm:sqref>E2</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings>
      <x14:dataValidations><x14:dataValidation type="list" allowBlank="1"><x14:formula1><xm:f>Other!A1:A3</xm:f></x14:formula1><xm:sqref>F2</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst>`;
  const columns = `<tableColumn name="City" totalsRowLabel="Total"/><tableColumn name="Two_x000a_lines" totalsRowFunction="sum">
    <calculatedColumnFormula>[City]*2</calculatedColumnFormula></tableColumn>`;
  const parts = {
    "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["table", "../tables/table1.xml"] }),
    "xl/tables/table1.xml": xml("table", `<tableColumns>${columns}</tableColumns>`).replace(
      "<table ",
      '<table displayName="Cities" ref="A1:B4" totalsRowCount="1" ',
    ),
  };
  assert.deepEqual(await contentOf(t, makeExcel("", { styles, after, parts })), [
    "== Sheet: Budget",
    "[filter A1:C9]",
    "[conditional B2:B3 B9] value between 1 and 5: bold, fill FF0000, and stop",
    "[conditional E2] =Other!A1: italic",
    "[conditional B2:B3 B9] colors min FF0000 to percent 50 theme 4",
    '[conditional B2:B3 B9] contains "a"',
    "[conditional B2:B3 B9] top 5%",
    '[validation C2] list "a,b", message "Pick\\none"',
    "[validation D2] whole number > 5, not blank, only a warning",
    "[validation F2] list Other!A1:A3, accepts other values",
    '[table Cities A1:B4] City ("Total") | Two\\nlines =[City]*2 (sum)',
  ]);
});

test("shows links, frozen rows and what a protected sheet allows", async (t) => {
  const before = `<sheetViews><sheetView><pane xSplit="1" ySplit="2" topLeftCell="B9" state="frozen"/></sheetView></sheetViews>`;
  const after = `<sheetProtection sheet="1" password="CAFE" objects="1" sort="0" selectLockedCells="1"/>
    <protectedRanges><protectedRange sqref="C9 B2:B3" name="Prices" hashValue="c2VjcmV0"/></protectedRanges>
    <hyperlinks><hyperlink ref="A10" location="Other!A1" display="no"/><hyperlink ref="A2" r:id="rId1" tooltip="Go_x000A_now"/>
      <hyperlink ref="B2:B4" r:id="rId1" location="top"/><hyperlink ref="C1" r:id="rId9"/></hyperlinks>`;
  const parts = {
    "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["hyperlink", "https://example.com/"] }),
  };
  const workbook = `<workbookProtection workbookPassword="CAFE" lockStructure="1" lockWindows="0"/><sheets><sheet name="Budget" r:id="rId1"/></sheets>`;
  const lines = await contentOf(t, makeExcel("", { before, after, parts, workbook }));
  assert.deepEqual(lines, [
    "== Sheet: Budget",
    "[frozen] 2 rows and 1 column",
    "[protected] with a password, allows to select unlocked cells, sort, edit scenarios",
    "[can edit B2:B3 C9] Prices, with a password",
    "[link C1] (its target is missing)",
    '[link A2] https://example.com/, message "Go\\nnow"',
    "[link B2:B4] https://example.com/#top",
    "[link A10] Other!A1",
    "",
    "== Protection",
    "Locked: the list of sheets, with a password",
  ]);
  assert.doesNotMatch(lines.join(), /CAFE|c2VjcmV0/);
});

test("does not take long with as many links as Excel allows", async (t) => {
  const numbers = Array.from({ length: 65_000 }, (_, index) => index + 1);
  const after = `<hyperlinks>${numbers.map((number) => `<hyperlink ref="A${number}" r:id="rId${number}"/>`).join("")}</hyperlinks>`;
  const links = Object.fromEntries(
    numbers.map((number) => [`rId${number}`, ["hyperlink", `https://example.com/${number}`]]),
  );
  const file = makeExcel("", { after, parts: { "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml(links) } });
  const { text } = await convertBytes(t, file, { seconds: 8 });
  assert.ok(text.includes("\n[link A65000] https://example.com/65000\n"), text.slice(0, 200));
});

test("does not show what is only split, or a protection that is off", async (t) => {
  const before = '<sheetViews><sheetView><pane xSplit="1200" state="split"/></sheetView></sheetViews>';
  const after = '<sheetProtection objects="1" formatCells="0"/>';
  const workbook = '<workbookProtection/><sheets><sheet name="Budget" r:id="rId1"/></sheets>';
  assert.deepEqual(await contentOf(t, makeExcel("", { before, after, workbook })), ["== Sheet: Budget"]);
});

test("shows the text of shapes, also in groups", async (t) => {
  const shape = (...lines) => {
    const paragraphs = lines.map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join("");
    return `<xdr:sp><xdr:spPr/><xdr:txBody><a:bodyPr/>${paragraphs}</xdr:txBody></xdr:sp>`;
  };
  const drawing = `<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main">
    <xdr:twoCellAnchor>${shape("Do not", "edit")}</xdr:twoCellAnchor><xdr:twoCellAnchor>${shape("")}</xdr:twoCellAnchor>
    <xdr:oneCellAnchor><xdr:grpSp>${shape("Draft")}</xdr:grpSp></xdr:oneCellAnchor></xdr:wsDr>`;
  const makeWith = (content) =>
    makeExcel(`<row>${number("A1", 1)}</row>`, {
      parts: {
        "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["drawing", "../drawings/drawing1.xml"] }),
        "xl/drawings/drawing1.xml": content,
      },
    });
  assert.deepEqual(await contentOf(t, makeWith(drawing)), [
    "== Sheet: Budget",
    "A: 1",
    "[shape] Do not<br>edit",
    "[shape] Draft",
  ]);
  // The rest of the sheet can still be read.
  const damaged = await contentOf(t, makeWith("<xdr:wsDr"));
  assert.deepEqual(damaged.slice(0, 2), ["== Sheet: Budget", "A: 1"]);
  assert.match(damaged[2], /^\[shape\] \(not shown: .+\)$/);
});

const chartXml = (title, plot) =>
  `<c:chartSpace xmlns:c="${DRAWING}/chart" xmlns:a="${DRAWING}/main"><c:chart>${title}<c:plotArea>${plot}</c:plotArea></c:chart></c:chartSpace>`;
const chartTitle = (text) =>
  `<c:title><c:tx><c:rich><a:p><a:r><a:t>${text}</a:t></a:r></a:p></c:rich></c:tx></c:title>`;
const cellsOf = (name, range) => `<c:${name}><c:numRef><c:f>${range}</c:f></c:numRef></c:${name}>`;
const seriesName = (text) =>
  `<c:tx><c:strRef><c:f>x</c:f><c:strCache><c:pt idx="0"><c:v>${text}</c:v></c:pt></c:strCache></c:strRef></c:tx>`;
const axis = (kind, id, side, inside = "") =>
  `<c:${kind}><c:axId val="${id}"/><c:axPos val="${side}"/>${inside}</c:${kind}>`;

function makeWithCharts(charts, options = {}) {
  const parts = charts.map((content, index) => [`xl/charts/chart${index}.xml`, content]);
  const links = charts.map((_, index) => [`rId${index}`, ["chart", `../charts/chart${index}.xml`]]);
  const frames = charts.map(
    (_, index) => `<xdr:graphicFrame><a:graphic><c:chart r:id="rId${index}"/></a:graphic></xdr:graphicFrame>`,
  );
  return makeExcel(`<row>${number("A1", 1)}</row>`, {
    ...options,
    parts: {
      "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["drawing", "../drawings/drawing1.xml"] }),
      "xl/drawings/drawing1.xml": `<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main" xmlns:c="${DRAWING}/chart" xmlns:r="${REL}">
        ${frames.join("")}</xdr:wsDr>`,
      "xl/drawings/_rels/drawing1.xml.rels": relationshipsXml(Object.fromEntries(links)),
      ...Object.fromEntries(parts),
    },
  });
}

test("shows the title, the series and the axes of charts, with ranges and not with the values of the cells", async (t) => {
  const scale =
    '<c:scaling><c:logBase val="10"/><c:orientation val="maxMin"/><c:max val="100"/><c:min val="1.0"/></c:scaling>';
  const bars = `<c:barChart><c:barDir val="bar"/><c:grouping val="stacked"/>
    <c:ser>${seriesName("Cost")}${cellsOf("cat", "Budget!$A$2:$A$9")}${cellsOf("val", "Budget!$B$2:$B$9")}</c:ser>
    <c:ser>${cellsOf("tx", "Budget!$C$1")}${cellsOf("val", "(Budget!$C$2,'My $ data'!$C$4)")}</c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart>`;
  const line = `<c:lineChart><c:grouping val="standard"/><c:ser>${seriesName("Share")}${cellsOf("val", "Shares")}</c:ser><c:axId val="4"/></c:lineChart>`;
  const axes = [
    axis("catAx", 1, "l", chartTitle("Team")),
    axis("valAx", 2, "b", chartTitle("Euros") + scale),
    axis("valAx", 4, "r", '<c:scaling><c:max val="1"/></c:scaling>'),
    axis("catAx", 3, "b", '<c:delete val="1"/>'),
  ];
  const points = (...values) =>
    values.map((value, index) => `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`).join("");
  const own = `<c:scatterChart><c:ser><c:xVal><c:numLit>${points(1, 2)}</c:numLit></c:xVal><c:yVal><c:numLit>${points(5, 6)}</c:numLit></c:yVal></c:ser><c:axId val="1"/><c:axId val="2"/></c:scatterChart>
    ${axis("valAx", 1, "b", chartTitle("Days"))}${axis("valAx", 2, "l", '<c:delete val="1"/>')}`;
  const file = makeWithCharts([
    chartXml(chartTitle("Costs"), bars + line + axes.join("")),
    chartXml("", own),
    "<broken",
  ]);
  assert.deepEqual(await contentOf(t, file), [
    "== Sheet: Budget",
    "A: 1",
    "[chart] Costs",
    "[series B2:B9 by A2:A9] Cost (bar, horizontal, stacked)",
    "[series (C2,'My $ data'!C4)] C1 (bar, horizontal, stacked)",
    "[series Shares] Share (line, second y axis)",
    "[x axis] Team",
    "[y axis] Euros, from 1 to 100, logarithmic, reversed",
    "[second y axis] up to 1",
    "[chart]",
    "[series] (no name) (scatter): 1 = 5 | 2 = 6",
    "[x axis] Days",
    "[y axis] not shown",
    "[chart] (not shown: its XML is damaged)",
  ]);
});

test("shows the chart of a sheet that has nothing else", async (t) => {
  const series = `<c:ser>${cellsOf("val", "Data!$B$2:$B$9")}${cellsOf("bubbleSize", "Data!$C$2:$C$9")}</c:ser>`;
  const chart = chartXml("", `<c:bubbleChart>${series}</c:bubbleChart>`);
  assert.deepEqual(await contentOf(t, makeWithCharts([chart], { sheet: "chartsheet" })), [
    "== Sheet: Budget (chart)",
    "A: 1",
    "[chart]",
    "[series Data!B2:B9, sizes Data!C2:C9] (no name) (bubble)",
  ]);
});
