// The examples of the page: two versions of a Word and of an Excel file. The text is ours.
import { makeZip, relationshipsXml } from "../test/helpers.js";

const TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const TEXTS = {
  en: {
    names: ["agreement", "budget"],
    header: (version) => `Draft ${version}`,
    title: "Cleaning agreement",
    parties: "This agreement is between Harbour Lane Bakery (the client) and Bright Corner (the cleaning company).",
    headings: ["Price", "Payment", "End of the agreement"],
    table: [["Service", "Price per month"], ["Shop, every day", "€420"], ["Windows, twice a month"]],
    windows: ["€80", "€95"],
    price: "The price does not include products that the client asks for.",
    payment: [
      ["The client pays each invoice within ", "30 days", " by bank transfer."],
      ["The client pays each invoice within ", "14 days", " by bank transfer."],
    ],
    note: ["Late payments have no extra cost.", "Late payments have an extra cost of 2% a month."],
    ending: "Either party can end this agreement with one month's notice in writing.",
    added: "The cleaning company returns all the keys on the last day.",
    sheet: "Costs",
    rows: ["Item", "January", "February", "Rent", "Electricity", "Flour", "Total", "Ovens", "Discount agreed by phone"],
  },
  es: {
    names: ["contrato", "presupuesto"],
    header: (version) => `Borrador ${version}`,
    title: "Contrato de limpieza",
    parties: "Este contrato es entre Panadería del Puerto (el cliente) y Rincón Claro (la empresa de limpieza).",
    headings: ["Precio", "Pago", "Fin del contrato"],
    table: [["Servicio", "Precio al mes"], ["Tienda, cada día", "420 €"], ["Cristales, dos veces al mes"]],
    windows: ["80 €", "95 €"],
    price: "El precio no incluye los productos que pida el cliente.",
    payment: [
      ["El cliente paga cada factura en un plazo de ", "30 días", " por transferencia."],
      ["El cliente paga cada factura en un plazo de ", "14 días", " por transferencia."],
    ],
    note: ["Los pagos tardíos no tienen ningún recargo.", "Los pagos tardíos tienen un recargo del 2 % al mes."],
    ending: "Cualquiera de las partes puede terminar este contrato con un mes de aviso por escrito.",
    added: "La empresa de limpieza devuelve todas las llaves el último día.",
    sheet: "Gastos",
    rows: ["Concepto", "Enero", "Febrero", "Alquiler", "Electricidad", "Harina", "Total", "Hornos", "Descuento acordado por teléfono"],
  },
};

// Yields { name, bytes } for each file.
export function* samples() {
  for (const [lang, text] of Object.entries(TEXTS)) {
    for (const version of [1, 2]) {
      yield { name: `${lang}/${text.names[0]}-v${version}.docx`, bytes: makeWord(text, version) };
      yield { name: `${lang}/${text.names[1]}-v${version}.xlsx`, bytes: makeExcel(text, version) };
    }
  }
}

function pack(main, types, parts) {
  const overrides = Object.entries(types).map(([name, type]) => `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`);
  const defaults = [["rels", "application/vnd.openxmlformats-package.relationships+xml"], ["xml", "application/xml"]];
  return makeZip({
    "[Content_Types].xml": `${HEAD}<Types xmlns="${TYPES}">${defaults.map(([name, type]) => `<Default Extension="${name}" ContentType="${type}"/>`).join("")}${overrides.join("")}</Types>`,
    "_rels/.rels": HEAD + relationshipsXml({ rId1: ["officeDocument", main] }),
    ...Object.fromEntries(Object.entries(parts).map(([name, content]) => [name, HEAD + content])),
  });
}

function makeWord(text, version) {
  const isNew = version === 2;
  const run = (value, inside = "") => `<w:r>${inside}<w:t xml:space="preserve">${value}</w:t></w:r>`;
  const p = (content, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${content}</w:p>`;
  const cell = (value) => `<w:tc><w:tcPr><w:tcW w:w="4500" w:type="dxa"/></w:tcPr>${p(run(value))}</w:tc>`;
  const [head, shop, windows] = text.table;
  const rows = [head, shop, [...windows, text.windows[version - 1]]].map((row) => `<w:tr>${row.map(cell).join("")}</w:tr>`);
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`);
  const table = `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders>${borders.join("")}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>${rows.join("")}</w:tbl>`;
  const root = (name, content) => `<w:${name} xmlns:w="${WORD}" xmlns:r="${OFFICE}">${content}</w:${name}>`;
  const [before, days, after] = text.payment[version - 1];
  const body = [
    p(run(text.title), "Title"),
    p(run(text.parties)),
    p(run(text.headings[0]), "Heading1"),
    table,
    p(run(text.price)),
    p(run(text.headings[1]), "Heading1"),
    p(`${run(before)}${run(days)}${run(after)}<w:r><w:footnoteReference w:id="1"/></w:r>`),
    p(run(text.headings[2]), "Heading1"),
    p(run(text.ending)),
    isNew ? p(run(text.added)) : "",
    '<w:sectPr><w:headerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>',
  ];
  const style = (id, name, content) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:qFormat/>${content}</w:style>`;
  const font = (size, color) => `<w:rPr><w:b/><w:color w:val="${color}"/><w:sz w:val="${size * 2}"/></w:rPr>`;
  return pack(
    "word/document.xml",
    {
      "word/document.xml": "wordprocessingml.document.main",
      "word/styles.xml": "wordprocessingml.styles",
      "word/footnotes.xml": "wordprocessingml.footnotes",
      "word/header1.xml": "wordprocessingml.header",
    },
    {
      "word/_rels/document.xml.rels": relationshipsXml({ rId1: ["styles", "styles.xml"], rId2: ["footnotes", "footnotes.xml"], rId3: ["header", "header1.xml"] }),
      "word/document.xml": root("document", `<w:body>${body.join("")}</w:body>`),
      "word/styles.xml": root(
        "styles",
        `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
        <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="160"/></w:pPr></w:style>
        ${style("Title", "Title", font(24, "1F3864"))}${style("Heading1", "heading 1", `<w:pPr><w:keepNext/></w:pPr>${font(14, isNew ? "C00000" : "1F3864")}`)}`,
      ),
      "word/footnotes.xml": root(
        "footnotes",
        `<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
        <w:footnote w:id="1">${p(run(text.note[version - 1], "<w:footnoteRef/>"))}</w:footnote>`,
      ),
      "word/header1.xml": root("hdr", p(run(text.header(version)))),
    },
  );
}

function makeExcel(text, version) {
  const isNew = version === 2;
  const [item, january, february, rent, electricity, flour, total, ovens, discount] = text.rows;
  const cell = (ref, value, style = 0) => {
    if (typeof value === "number") return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
    if (value.startsWith("=")) return `<c r="${ref}" s="${style}"><f>${value.slice(1).split("->")[0]}</f><v>${value.split("->")[1]}</v></c>`;
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${value}</t></is></c>`;
  };
  const rows = [
    [item, january, february],
    [rent, 1200, 1200],
    [electricity, 310, isNew ? 345 : 310],
    ...(isNew ? [[ovens, 0, 260]] : []),
    [flour, 540, 540],
  ];
  const last = rows.length;
  // In the first version, the sum of February leaves out the last row and nobody can see it.
  const sum = (column, end) => rows.slice(1, end).reduce((all, row) => all + row[column], 0);
  rows.push([total, `=SUM(B2:B${last})->${sum(1, last)}`, isNew ? `=SUM(C2:C${last})->${sum(2, last)}` : `=SUM(C2:C${last - 1})->${sum(2, last - 1)}`]);
  const styleOf = (row, column) => (row === 0 || (row === last && column === 0) ? 1 : column === 0 ? 0 : row === last ? 3 : 2);
  const data = rows.map((row, at) => `<row r="${at + 1}">${row.map((value, column) => cell(`${"ABC"[column]}${at + 1}`, value, styleOf(at, column))).join("")}</row>`);
  const root = (name, content) => `<${name} xmlns="${SHEET}" xmlns:r="${OFFICE}">${content}</${name}>`;
  const money = isNew ? "#,##0.00\\ &quot;€&quot;" : "#,##0";
  return pack(
    "xl/workbook.xml",
    {
      "xl/workbook.xml": "spreadsheetml.sheet.main",
      "xl/worksheets/sheet1.xml": "spreadsheetml.worksheet",
      "xl/styles.xml": "spreadsheetml.styles",
      "xl/comments1.xml": "spreadsheetml.comments",
    },
    {
      "xl/workbook.xml": root("workbook", `<sheets><sheet name="${text.sheet}" sheetId="1" r:id="rId1"/></sheets>`),
      "xl/_rels/workbook.xml.rels": relationshipsXml({ rId1: ["worksheet", "worksheets/sheet1.xml"], rId2: ["styles", "styles.xml"] }),
      "xl/worksheets/sheet1.xml": root("worksheet", `<cols><col min="1" max="3" width="18" customWidth="1"/></cols><sheetData>${data.join("")}</sheetData>`),
      "xl/styles.xml": root(
        "styleSheet",
        `<numFmts count="1"><numFmt numFmtId="164" formatCode="${money}"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
        <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
        <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
        <cellXfs count="4">${[[0, 0], [0, 1], [164, 0], [164, 1]].map(([format, font]) => `<xf numFmtId="${format}" fontId="${font}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>`).join("")}</cellXfs>`,
      ),
      "xl/worksheets/_rels/sheet1.xml.rels": relationshipsXml({ rId1: ["comments", "../comments1.xml"] }),
      "xl/comments1.xml": root("comments", `<authors><author>Bright Corner</author></authors><commentList>${isNew ? `<comment ref="C4" authorId="0"><text><t>${discount}</t></text></comment>` : ""}</commentList>`),
    },
  );
}
