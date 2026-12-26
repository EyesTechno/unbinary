// The examples of the page: two versions of a Word, an Excel and a PDF file.
import { makeZip, relationshipsXml } from "../test/helpers.js";
import { TEXTS } from "./sample-texts.js";

const TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// Yields { name, bytes } for each file.
export function* samples() {
  for (const [lang, text] of Object.entries(TEXTS)) {
    for (const version of [1, 2]) {
      yield { name: `${lang}/${text.names[0]}-v${version}.docx`, bytes: makeWord(text, version) };
      yield { name: `${lang}/${text.names[1]}-v${version}.xlsx`, bytes: makeExcel(text, version) };
      yield { name: `${lang}/${text.names[2]}-v${version}.pdf`, bytes: makePdf(text.travel, version) };
    }
  }
}

// A file of Office. `main` is the part where it starts, and `types` says the type of each part of Office in it.
function pack(main, types, parts) {
  const defaults = [
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
  ];
  const typeOf = (type) => `application/vnd.openxmlformats-officedocument.${type}+xml`;
  const overrides = Object.entries(types).map(
    ([name, type]) => `<Override PartName="/${name}" ContentType="${typeOf(type)}"/>`,
  );
  return makeZip({
    "[Content_Types].xml": `${HEAD}<Types xmlns="${TYPES}">${defaults.join("")}${overrides.join("")}</Types>`,
    "_rels/.rels": HEAD + relationshipsXml({ rId1: ["officeDocument", main] }),
    ...Object.fromEntries(Object.entries(parts).map(([name, content]) => [name, HEAD + content])),
  });
}

const wordRoot = (name, content) => `<w:${name} xmlns:w="${WORD}" xmlns:r="${OFFICE}">${content}</w:${name}>`;
const makeRun = (value, inside = "") => `<w:r>${inside}<w:t xml:space="preserve">${value}</w:t></w:r>`;
const makeParagraph = (content, style) =>
  `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${content}</w:p>`;

function makeWord(text, version) {
  const parts = {
    "word/document.xml": wordRoot("document", `<w:body>${wordBody(text, version)}</w:body>`),
    "word/styles.xml": wordRoot("styles", wordStyles(version)),
    "word/footnotes.xml": wordRoot("footnotes", wordFootnotes(text.note[version - 1])),
    "word/header1.xml": wordRoot("hdr", makeParagraph(makeRun(text.header(version)))),
  };
  const relationships = {
    rId1: ["styles", "styles.xml"],
    rId2: ["footnotes", "footnotes.xml"],
    rId3: ["header", "header1.xml"],
  };
  return pack(
    "word/document.xml",
    {
      "word/document.xml": "wordprocessingml.document.main",
      "word/styles.xml": "wordprocessingml.styles",
      "word/footnotes.xml": "wordprocessingml.footnotes",
      "word/header1.xml": "wordprocessingml.header",
    },
    { "word/_rels/document.xml.rels": relationshipsXml(relationships), ...parts },
  );
}

function wordBody(text, version) {
  const [price, payment, end] = text.headings.map((heading) => makeParagraph(makeRun(heading), "Heading1"));
  const [before, days, after] = text.payment[version - 1];
  const note = '<w:r><w:footnoteReference w:id="1"/></w:r>';
  const size = '<w:pgSz w:w="11906" w:h="16838"/>';
  const margins =
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>';
  return [
    makeParagraph(makeRun(text.title), "Title"),
    makeParagraph(makeRun(text.parties)),
    price,
    wordTable(text, version),
    makeParagraph(makeRun(text.price)),
    payment,
    makeParagraph(`${makeRun(before)}${makeRun(days)}${makeRun(after)}${note}`),
    end,
    makeParagraph(makeRun(text.ending)),
    version === 2 ? makeParagraph(makeRun(text.added)) : "",
    `<w:sectPr><w:headerReference w:type="default" r:id="rId3"/>${size}${margins}</w:sectPr>`,
  ].join("");
}

function wordTable(text, version) {
  const [head, shop, windows] = text.table;
  const cell = (value) =>
    `<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr>${makeParagraph(makeRun(value))}</w:tc>`;
  const rows = [head, shop, [...windows, text.windows[version - 1]]];
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map(
    (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`,
  );
  return [
    '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/>',
    `<w:tblBorders>${borders.join("")}</w:tblBorders></w:tblPr>`,
    '<w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>',
    ...rows.map((row) => `<w:tr>${row.map(cell).join("")}</w:tr>`),
    "</w:tbl>",
  ].join("");
}

function wordStyles(version) {
  const style = (id, name, content) =>
    [
      `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>`,
      `<w:basedOn w:val="Normal"/><w:qFormat/>${content}</w:style>`,
    ].join("");
  const font = (size, color) => `<w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size * 2}"/></w:rPr>`;
  const heading = `<w:pPr><w:keepNext/></w:pPr>${font(14, version === 2 ? "C00000" : "1F3864")}`;
  return [
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr>',
    "</w:rPrDefault></w:docDefaults>\n        ",
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>',
    '<w:pPr><w:spacing w:after="160"/></w:pPr></w:style>\n        ',
    style("Title", "Title", font(24, "1F3864")),
    style("Heading1", "heading 1", heading),
  ].join("");
}

function wordFootnotes(note) {
  const line = (type, id, content) =>
    `<w:footnote w:type="${type}" w:id="${id}"><w:p><w:r><w:${content}/></w:r></w:p></w:footnote>`;
  return [
    line("separator", -1, "separator"),
    line("continuationSeparator", 0, "continuationSeparator"),
    `\n        <w:footnote w:id="1">${makeParagraph(makeRun(note, "<w:footnoteRef/>"))}</w:footnote>`,
  ].join("");
}

const excelRoot = (name, content) => `<${name} xmlns="${SHEET}" xmlns:r="${OFFICE}">${content}</${name}>`;

// The formats of the cells, by their place in the styles of the file.
const STYLE = { text: 0, title: 1, money: 2, total: 3 };

function makeExcel(text, version) {
  const sheet = `<sheet name="${text.sheet}" sheetId="1" r:id="rId1"/>`;
  const columns = '<cols><col min="1" max="3" width="18" customWidth="1"/></cols>';
  const rows = excelRows(text.rows, version);
  const discount = `<comment ref="C4" authorId="0"><text><t>${text.rows.at(-1)}</t></text></comment>`;
  const comments = `<commentList>${version === 2 ? discount : ""}</commentList>`;
  return pack(
    "xl/workbook.xml",
    {
      "xl/workbook.xml": "spreadsheetml.sheet.main",
      "xl/worksheets/sheet1.xml": "spreadsheetml.worksheet",
      "xl/styles.xml": "spreadsheetml.styles",
      "xl/comments1.xml": "spreadsheetml.comments",
    },
    {
      "xl/workbook.xml": excelRoot("workbook", `<sheets>${sheet}</sheets>`),
      "xl/_rels/workbook.xml.rels": relationshipsXml({
        rId1: ["worksheet", "worksheets/sheet1.xml"],
        rId2: ["styles", "styles.xml"],
      }),
      "xl/worksheets/sheet1.xml": excelRoot("worksheet", `${columns}<sheetData>${rows}</sheetData>`),
      "xl/styles.xml": excelRoot("styleSheet", excelStyles(version)),
      "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["comments", "../comments1.xml"] }),
      "xl/comments1.xml": excelRoot("comments", `<authors><author>Bright Corner</author></authors>${comments}`),
    },
  );
}

function excelRows([item, january, february, rent, electricity, flour, total, ovens], version) {
  const isNew = version === 2;
  const rows = [
    [item, january, february],
    [rent, 1200, 1200],
    [electricity, 310, isNew ? 345 : 310],
    ...(isNew ? [[ovens, 0, 260]] : []),
    [flour, 540, 540],
  ];
  const last = rows.length;
  const sum = (column, end) => ({
    formula: `SUM(${"ABC"[column]}2:${"ABC"[column]}${end})`,
    value: rows.slice(1, end).reduce((all, row) => all + row[column], 0),
  });
  // In the first version, the sum of February leaves out the last row and nobody can see it.
  rows.push([total, sum(1, last), sum(2, isNew ? last : last - 1)]);
  const styleOf = (row, column) => {
    if (row === 0) return STYLE.title;
    if (column === 0) return row === last ? STYLE.title : STYLE.text;
    return row === last ? STYLE.total : STYLE.money;
  };
  const makeRow = (row, at) => {
    const cells = row.map((value, column) => excelCell(`${"ABC"[column]}${at + 1}`, value, styleOf(at, column)));
    return `<row r="${at + 1}">${cells.join("")}</row>`;
  };
  return rows.map(makeRow).join("");
}

// `value` is a number, a text or { formula, value }.
function excelCell(place, value, style) {
  if (typeof value === "number") return `<c r="${place}" s="${style}"><v>${value}</v></c>`;
  if (value.formula) return `<c r="${place}" s="${style}"><f>${value.formula}</f><v>${value.value}</v></c>`;
  return `<c r="${place}" s="${style}" t="inlineStr"><is><t>${value}</t></is></c>`;
}

function excelStyles(version) {
  const money = version === 2 ? "#,##0.00\\ &quot;€&quot;" : "#,##0";
  const font = (isBold) => `<font>${isBold ? "<b/>" : ""}<sz val="11"/><name val="Calibri"/></font>`;
  const fill = (pattern) => `<fill><patternFill patternType="${pattern}"/></fill>`;
  const cell = (format, fontId) =>
    [
      `<xf numFmtId="${format}" fontId="${fontId}" fillId="0" borderId="0" xfId="0"`,
      ' applyNumberFormat="1" applyFont="1"/>',
    ].join("");
  return [
    `<numFmts count="1"><numFmt numFmtId="164" formatCode="${money}"/></numFmts>`,
    `<fonts count="2">${font(false)}${font(true)}</fonts>\n        `,
    `<fills count="2">${fill("none")}${fill("gray125")}</fills>`,
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>\n        ',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>\n        ',
    // In the order of STYLE.
    `<cellXfs count="4">${cell(0, 0)}${cell(0, 1)}${cell(164, 0)}${cell(164, 1)}</cellXfs>`,
  ].join("");
}

const LETTERS_IN_LINE = 66;
const LINES_IN_FIRST_PAGE = 13;

function makePdf({ title, page, text }, version) {
  const lines = [title, "", ...text(version === 2).flatMap((paragraph) => [...cutLines(paragraph), ""])];
  const pages = [lines.slice(0, LINES_IN_FIRST_PAGE), lines.slice(LINES_IN_FIRST_PAGE)];
  const show = (line) => `(${line.replaceAll("€", "\x80").replace(/[\\()]/g, "\\$&")}) Tj T*`;
  const contents = pages.map((all, index) => {
    const body = all.map((line, at) => (index === 0 && at === 0 ? `/F2 22 Tf ${show(line)} /F1 13 Tf` : show(line)));
    const foot = `BT /F1 10 Tf 270 50 Td ${show(page(index + 1))} ET`;
    return `BT /F1 13 Tf 20 TL 70 760 Td\n${body.join("\n")}\nET\n${foot}`;
  });
  const font = (name) => `<</Type/Font/Subtype/Type1/BaseFont/${name}/Encoding/WinAnsiEncoding>>`;
  const look = "/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>";
  return joinObjects([
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Count 2/Kids[5 0 R 7 0 R]>>",
    font("Helvetica"),
    font("Helvetica-Bold"),
    ...contents.flatMap((content, index) => [
      `<</Type/Page/Parent 2 0 R${look}/Contents ${6 + index * 2} 0 R>>`,
      `<</Length ${content.length}>>stream\n${content}\nendstream`,
    ]),
  ]);
}

function cutLines(paragraph) {
  const lines = [];
  let line = "";
  for (const word of paragraph.split(" ")) {
    if (`${line} ${word}`.length > LETTERS_IN_LINE) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

// A PDF with these objects, and the table of where each one is.
function joinObjects(objects) {
  let file = "%PDF-1.4\n";
  const places = objects.map((object, index) => {
    const place = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(place).padStart(10, "0")} 00000 n \n`;
  });
  const start = file.length;
  const count = objects.length + 1;
  file += `xref\n0 ${count}\n0000000000 65535 f \n${places.join("")}`;
  file += `trailer<</Size ${count}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}
