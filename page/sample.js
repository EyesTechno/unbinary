// The examples of the page: two versions of a Word, an Excel and a PDF file. The text is ours.
import { makeZip, relationshipsXml } from "../test/helpers.js";

const TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const TEXTS = {
  en: {
    names: ["agreement", "budget", "travel-rules"],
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
    travel: {
      title: "Travel rules",
      page: (page) => `Page ${page} of 2`,
      text: (isNew) => [
        `These rules are for everybody who travels for the bakery. ${isNew ? "They also apply to people who work with us for a few days. " : ""}Ask for permission before you buy a ticket, and send the reason, the dates and the price by email to the office.`,
        "Trains: buy the cheapest ticket that arrives on time. First class is only for trips of more than four hours.",
        `Hotels: the bakery pays up to ${isNew ? "€130" : "€110"} for each night, with breakfast. If there is no room for that price, ask the office before you book.`,
        "Food: you do not need receipts for less than €10. For the rest, keep them and send a photo.",
        `Cars: the bakery pays ${isNew ? "€0.26" : "€0.24"} for each kilometre with your own car, and also the car park and the tolls.`,
        `Send all your costs within ${isNew ? "15" : "30"} days after the trip. The office pays them with your next salary.`,
        "If something goes wrong during a trip, call the office at any time. Your safety is more important than the price.",
      ],
    },
  },
  es: {
    names: ["contrato", "presupuesto", "normas-de-viaje"],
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
    travel: {
      title: "Normas de viaje",
      page: (page) => `Página ${page} de 2`,
      text: (isNew) => [
        `Estas normas son para todas las personas que viajan por la panadería. ${isNew ? "También se aplican a quien trabaja con nosotros solo unos días. " : ""}Pide permiso antes de comprar un billete, y envía el motivo, las fechas y el precio por correo a la oficina.`,
        "Trenes: compra el billete más barato que llegue a tiempo. La primera clase es solo para viajes de más de cuatro horas.",
        `Hoteles: la panadería paga hasta ${isNew ? "130 €" : "110 €"} por noche, con desayuno. Si no hay habitación por ese precio, pregunta a la oficina antes de reservar.`,
        "Comida: no necesitas recibos de menos de 10 €. Guarda los demás y envía una foto.",
        `Coches: la panadería paga ${isNew ? "0,26 €" : "0,24 €"} por cada kilómetro con tu propio coche, y también el aparcamiento y los peajes.`,
        `Envía todos tus gastos en los ${isNew ? "15" : "30"} días después del viaje. La oficina los paga con tu siguiente nómina.`,
        "Si algo va mal durante un viaje, llama a la oficina a cualquier hora. Tu seguridad es más importante que el precio.",
      ],
    },
  },
};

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

function makePdf({ title, page, text }, version) {
  const lines = [title, ""];
  for (const paragraph of text(version === 2)) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      if (`${line} ${word}`.length > 66) {
        lines.push(line);
        line = word;
      } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line, "");
  }
  const half = 13;
  const pages = [lines.slice(0, half), lines.slice(half)];
  const show = (line) => `(${line.replaceAll("€", "\x80").replace(/[\\()]/g, "\\$&")}) Tj T*`;
  const contents = pages.map((all, index) => {
    const body = all.map((line, at) => (index === 0 && at === 0 ? `/F2 22 Tf ${show(line)} /F1 13 Tf` : show(line)));
    return `BT /F1 13 Tf 20 TL 70 760 Td\n${body.join("\n")}\nET\nBT /F1 10 Tf 270 50 Td ${show(page(index + 1))} ET`;
  });
  const font = (name) => `<</Type/Font/Subtype/Type1/BaseFont/${name}/Encoding/WinAnsiEncoding>>`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Count 2/Kids[5 0 R 7 0 R]>>",
    font("Helvetica"),
    font("Helvetica-Bold"),
    ...contents.flatMap((content, index) => [
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>>>/Contents ${6 + index * 2} 0 R>>`,
      `<</Length ${content.length}>>stream\n${content}\nendstream`,
    ]),
  ];
  let file = "%PDF-1.4\n";
  const places = objects.map((object, index) => {
    const place = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(place).padStart(10, "0")} 00000 n \n`;
  });
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.join("")}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${file.length}\n%%EOF\n`;
  return Buffer.from(file, "latin1");
}
