import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, makeZip, relationshipsXml } from "../helpers.js";

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const xml = (root, content, main = MAIN) => `<${root} xmlns="${main}" xmlns:r="${REL}">${content}</${root}>`;

function makeExcel(rows, { workbook = "", strings = "", styles = "", links = {}, parts = {}, sheet = "worksheet" } = {}) {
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
    "xl/worksheets/sheet1.xml": xml("worksheet", `<sheetData>${rows}</sheetData>`),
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
  assert.deepEqual(await contentOf(t, makeExcel(rows)), ["== Sheet: Budget", "A: =SUM(B1:B2) -> 3 | B: {=1+1}"]);
});

test("moves the references of shared formulas", async (t) => {
  const text = `A1+$A$1+A$1+LOG10(A1)&amp;"A1"&amp;'A1 b'!B2&amp;T[A1]&amp;x.A1&amp;A:B&amp;$A:B&amp;1:2&amp;A1_x&amp;XFD1`;
  const rows = `<row r="1">${formula("C1", text, 't="shared" si="0"')}</row>
    <row r="2">${formula("D2", "", 't="shared" si="0"')}</row><row r="3">${formula("D3", "", 't="shared" si="9"')}</row>`;
  assert.deepEqual((await contentOf(t, makeExcel(rows))).slice(2), [
    `D: =B2+$A$1+B$1+LOG10(B2)&"A1"&'A1 b'!C3&T[A1]&x.A1&B:C&$A:C&2:3&A1_x&A2`,
    "D: =?",
  ]);
});

test("shows dates and times instead of their numbers", async (t) => {
  const formats = [14, 22, 20, 46, 170, 171, 172].map((id) => `<xf numFmtId="${id}"/>`).join("");
  const styles = `<numFmts><numFmt numFmtId="170" formatCode="[$-409]d\\-mmm;@"/><numFmt numFmtId="171" formatCode="0.0&quot;days&quot;"/>
    <numFmt numFmtId="172" formatCode="[Red]#,##0"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs>${formats}</cellXfs>`;
  const values = [45322, 45322.5, 0.25, 1.5, 59, 60, 61, 5, 5].map((value, index) =>
    number(`${"ABCDEFGHI"[index]}1`, value, [0, 1, 2, 3, 4, 4, 4, 5, 6][index]),
  );
  const row = `<row r="1">${values.join("")}${number("J1", -1, 0)}</row>`;
  assert.deepEqual(await contentOf(t, makeExcel(row, { styles })), [
    "== Sheet: Budget",
    "A: 2024-01-31 | B: 2024-01-31 12:00:00 | C: 06:00:00 | D: 36:00:00 | E: 1900-02-28 | F: 1900-02-29 | G: 1900-03-01 | H: 5 | I: 5 | J: -1",
  ]);
  const workbook = '<workbookPr date1904="1"/><sheets><sheet name="Mac" r:id="rId1"/></sheets>';
  const mac = await contentOf(t, makeExcel(`<row>${number("A1", 1, 0)}</row>`, { styles, workbook }));
  assert.deepEqual(mac, ["== Sheet: Mac", "A: 1904-01-02"]);
});

test("shows hidden sheets, names and comments", async (t) => {
  const workbook = `<sheets><sheet name="A" r:id="rId1" state="veryHidden"/><sheet name="Gone" r:id="rId9"/></sheets>
    <definedNames><definedName name="Tax">0.21</definedName><definedName name="Area" localSheetId="0">A!$A$1</definedName></definedNames>`;
  const comments = '<authors><author>Ann</author></authors><commentList><comment ref="B2" authorId="0"><text><t>Check</t></text></comment></commentList>';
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
