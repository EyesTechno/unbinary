import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeWord, makeZip, wordParts, wordXml } from "../helpers.js";

const p = (text, properties = "") => `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;

test("shows paragraphs, tabs and line breaks", async (t) => {
  const body = `${p("One &amp; two")}<w:p/><w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r></w:p>`;
  assert.deepEqual(await contentOf(t, makeWord(body)), ["One & two", "", "a\tb", "c"]);
});

test("marks headings and lists, also from styles based on others", async (t) => {
  const styles = wordXml(
    "styles",
    `<w:style w:styleId="Titre2"><w:name w:val="heading 2"/></w:style>
     <w:style w:styleId="Mine"><w:name w:val="Mine"/><w:basedOn w:val="Titre2"/></w:style>
     <w:style w:styleId="Bullet"><w:name w:val="List Bullet"/><w:pPr><w:numPr><w:numId w:val="3"/></w:numPr></w:pPr></w:style>
     <w:style w:styleId="Loop"><w:name w:val="Loop"/><w:basedOn w:val="Loop"/></w:style>`,
  );
  const list = '<w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr>';
  const body = [
    p("Heading", '<w:pStyle w:val="Mine"/>'),
    p("Item", '<w:pStyle w:val="Bullet"/>'),
    p("Inner", list),
    p("Not a list", '<w:pStyle w:val="Bullet"/><w:numPr><w:numId w:val="0"/></w:numPr>'),
    p("Loop", '<w:pStyle w:val="Loop"/>'),
  ].join("");
  const file = makeWord(body, { rId1: ["styles", "styles.xml"] }, { "word/styles.xml": styles });
  const lines = await contentOf(t, file);
  assert.deepEqual(lines.slice(0, 5), ["## Heading", "- Item", "  - Inner", "Not a list", "Loop"]);
});

test("shows each style in one line, by name", async (t) => {
  const styles = wordXml(
    "styles",
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:ascii="Old" w:hAnsiTheme="minorHAnsi" w:cs="Arial"/><w:sz w:val="22"/>
       <w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>
     <w:style w:type="paragraph" w:styleId="T"><w:name w:val="Title"/><w:basedOn w:val="N"/><w:next w:val="N"/><w:rsid w:val="00F91EE7"/>
       <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="0" w:line="276" w:lineRule="auto"/><w:ind w:left="720" w:hanging="5"/><w:jc w:val="center"/></w:pPr>
       <w:rPr><w:b/><w:bCs/><w:i w:val="0"/><w:iCs/><w:color w:val="2F5496" w:themeColor="accent1" w:themeShade="BF"/><w:spacing w:val="-10"/>
       <w:sz w:val="33"/><w:u w:val="single"/><w:kern w:val="28"/></w:rPr></w:style>
     <w:style w:type="table" w:styleId="G"><w:name w:val="Grid"/><w:basedOn w:val="Gone"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblBorders>
       <w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:color="auto"/><w:left w:val="nil"/></w:tblBorders></w:tblPr>
       <w:tblStylePr w:type="firstRow"><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="FDE9D9"/></w:tcPr></w:tblStylePr></w:style>
     <w:style w:styleId="N"><w:name w:val="Normal"/><w:pPr><w:spacing w:line="240" w:lineRule="exact"/><w:tabs><w:tab w:val="left" w:pos="100"/></w:tabs></w:pPr></w:style>`,
  );
  const table = `<w:tbl><w:tblPr><w:tblStyle w:val="G"/></w:tblPr><w:tr><w:tc>${p("Text", '<w:pStyle w:val="T"/>')}</w:tc></w:tr></w:tbl>`;
  const file = makeWord(table, { rId1: ["styles", "styles.xml"] }, { "word/styles.xml": styles });
  const lines = await contentOf(t, file);
  assert.deepEqual(lines.slice(lines.indexOf("== Styles")), [
    "== Styles",
    "Defaults: font minorHAnsi (theme), cs font Arial, 11 pt",
    "Grid (table, based on Gone): border top+bottom single 0.5 pt auto, border left none, firstRow [fill FDE9D9]",
    "Normal (paragraph): line exactly 12 pt, tab left at 5 pt",
    "Title (paragraph, based on Normal): keep with next, space before 12 pt, line 1.15, indent left 36 pt, hanging 0.25 pt, " +
      "align center, bold, cs italic, color 2F5496 (theme accent1 shade BF), letter spacing -0.5 pt, 16.5 pt, underline single, kern 28",
  ]);
});

// The styles of a document that uses all of them, except the one of what is not in a list.
async function stylesOf(t, styles) {
  const ids = [...styles.matchAll(/(?<!w:default="1" )w:styleId="(\w+)"/g)].map(([, id]) => id);
  const uses = ids.map((id) => p("Text", `<w:pStyle w:val="${id}"/>`));
  const parts = { "word/styles.xml": wordXml("styles", styles) };
  const lines = await contentOf(t, makeWord(uses.join(""), { rId1: ["styles", "styles.xml"] }, parts));
  return lines.slice(lines.indexOf("== Styles") + 1);
}

const paragraphStyle = (name, paragraph, text = "", base = "") =>
  `<w:style w:type="paragraph" w:styleId="${name.replace(" ", "")}"><w:name w:val="${name}"/>
     ${base && `<w:basedOn w:val="${base}"/>`}<w:pPr>${paragraph}</w:pPr><w:rPr>${text}</w:rPr></w:style>`;

test("shows the same styles from Word as from LibreOffice, which writes what they inherit too", async (t) => {
  const defaults = (inside) =>
    `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:sz w:val="22"/><w:lang w:val="es-ES"/></w:rPr>
      </w:rPrDefault><w:pPrDefault><w:pPr>${inside}</w:pPr></w:pPrDefault></w:docDefaults>`;
  const tableOf = (left, more = "") =>
    `<w:style w:type="table" w:styleId="T"><w:name w:val="Normal Table"/><w:tblPr>${more}<w:tblCellMar><w:${left} w:w="108"/></w:tblCellMar></w:tblPr></w:style>`;
  const fromWord =
    defaults("<w:suppressAutoHyphens/>") +
    paragraphStyle("Normal", '<w:spacing w:after="160" w:line="259" w:lineRule="auto"/>') +
    paragraphStyle(
      "heading 1",
      "<w:keepNext/>",
      '<w:color w:val="2F5496" w:themeColor="accent1" w:themeShade="BF"/>',
      "Normal",
    ) +
    tableOf("left", '<w:tblInd w:w="0" w:type="dxa"/>') +
    '<w:style w:type="numbering" w:default="1" w:styleId="N"><w:name w:val="No List"/></w:style>';
  const fromLibreOffice =
    defaults('<w:suppressAutoHyphens w:val="true"/>') +
    paragraphStyle(
      "Normal",
      `<w:widowControl/><w:suppressAutoHyphens w:val="true"/><w:bidi w:val="0"/>
       <w:spacing w:lineRule="auto" w:line="259" w:before="0" w:after="160"/><w:jc w:val="start"/>`,
      '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:color w:val="auto"/><w:kern w:val="0"/><w:sz w:val="22"/><w:lang w:val="es-ES"/>',
    ) +
    paragraphStyle(
      "Heading 1",
      '<w:keepNext w:val="true"/><w:spacing w:before="0" w:after="160"/>',
      '<w:color w:val="2f5496" w:themeColor="accent1" w:themeShade="bf"/>',
      "Normal",
    ) +
    tableOf("start");
  const styles = await stylesOf(t, fromWord);
  assert.deepEqual(styles, [
    "Defaults: font Arial, 11 pt, lang es-ES, suppressAutoHyphens",
    "Normal (paragraph): space after 8 pt, line 1.079",
    "Normal Table (table): tblCellMar [left w=108]",
    "heading 1 (paragraph, based on Normal): keep with next, color 2F5496 (theme accent1 shade BF)",
  ]);
  assert.deepEqual(await stylesOf(t, fromLibreOffice), styles);
});

test("shows what a style says to take away what it would inherit", async (t) => {
  const base = paragraphStyle(
    "Base",
    '<w:keepNext/><w:spacing w:before="120" w:line="360"/><w:ind w:left="200" w:hanging="100"/>',
    "<w:b/>",
  );
  const away = paragraphStyle(
    "Away",
    '<w:keepNext w:val="0"/><w:spacing w:before="0" w:line="240"/><w:ind w:left="0" w:firstLine="0"/>',
    '<w:b w:val="0"/>',
    "Base",
  );
  const [shown] = await stylesOf(t, base + away);
  assert.equal(
    shown,
    "Away (paragraph, based on Base): not keep with next, space before 0 pt, line 1, indent left 0 pt, first line 0 pt, not bold",
  );
  const tab = (kind, at) => `<w:tab w:val="${kind}" w:pos="${at}"/>`;
  const withTab = paragraphStyle("Base", `<w:tabs>${tab("left", 200)}</w:tabs>`);
  const cleared = paragraphStyle("Away", `<w:tabs>${tab("clear", 200)}${tab("clear", 700)}</w:tabs>`, "", "Base");
  assert.equal((await stylesOf(t, withTab + cleared))[0], "Away (paragraph, based on Base): tab clear at 10 pt");
  // In a table, a paragraph has the format of the table unless its style says another one.
  const table =
    '<w:style w:type="table" w:styleId="T"><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>';
  const plain = paragraphStyle("Plain", '<w:spacing w:before="0" w:after="0"/>', '<w:i w:val="0"/>');
  assert.equal((await stylesOf(t, plain))[0], "Plain (paragraph)");
  assert.equal((await stylesOf(t, plain + table))[0], "Plain (paragraph): space after 0 pt, not italic");
});

test("shows only the styles that something uses, unless it is a template", async (t) => {
  const style = (id, inside = "", attributes = "") =>
    `<w:style ${attributes} w:styleId="${id}"><w:name w:val="${id}"/>${inside}</w:style>`;
  const styles = [
    style("Normal", "", 'w:default="1"'),
    style("Base"),
    style("Used", '<w:basedOn w:val="Base"/>'),
    style("Caption"),
    style("Unused"),
  ];
  const links = { rId1: ["styles", "styles.xml"], rId2: ["header", "header1.xml"] };
  const parts = {
    "word/styles.xml": wordXml("styles", styles.join("")),
    "word/header1.xml": wordXml("hdr", p("Draft", '<w:pStyle w:val="Caption"/>')),
  };
  const namesOf = async (more = {}) => {
    const lines = await contentOf(t, makeWord(p("Text", '<w:pStyle w:val="Used"/>'), links, { ...parts, ...more }));
    return lines.slice(lines.indexOf("== Styles") + 1).map((line) => line.split(" ")[0]);
  };
  assert.deepEqual(await namesOf(), ["Base", "Normal", "Used", "caption"]);
  const type = "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
  const template = {
    "[Content_Types].xml": `<Types><Override PartName="/word/document.xml" ContentType="${type}"/></Types>`,
  };
  assert.deepEqual(await namesOf(template), ["Base", "Normal", "Unused", "Used", "caption"]);
});

test("shows a table row in one line, with tables inside others", async (t) => {
  const cell = (content) => `<w:tc>${content}</w:tc>`;
  const inner = `<w:tbl><w:tr>${cell(p("x"))}${cell(p("y"))}</w:tr></w:tbl>`;
  const body = `<w:tbl>
    <w:tr>${cell(p("a") + p("b"))}<w:sdt><w:sdtContent>${cell(p("c"))}</w:sdtContent></w:sdt></w:tr>
    <w:tr><w:trPr><w:ins w:id="1"/></w:trPr>${cell(inner + p(""))}</w:tr></w:tbl>`;
  assert.deepEqual(await contentOf(t, makeWord(body)), ["| a<br>b | c |", "{+| | x | y |<br> |+}"]);
});

test("says which cells of a table are merged", async (t) => {
  const cell = (text, properties = "") => `<w:tc><w:tcPr>${properties}</w:tcPr>${p(text)}</w:tc>`;
  const span = (columns) => `<w:gridSpan w:val="${columns}"/>`;
  const row = (...cells) => `<w:tr>${cells.join("")}</w:tr>`;
  const table = [
    row(cell("Service"), cell("Plan"), cell("Price")),
    row(cell("Support", '<w:vMerge w:val="restart"/>'), cell("Basic"), cell("100")),
    row(cell("", "<w:vMerge/>"), cell("Full"), cell("200")),
    row(cell("Total", span(2)), cell("300")),
    row(cell("", `${span(2)}<w:vMerge w:val="continue"/>`), cell("EUR")),
  ];
  assert.deepEqual(await contentOf(t, makeWord(`<w:tbl>${table.join("")}</w:tbl>`)), [
    "| Service | Plan | Price |",
    "| Support | Basic | 100 |",
    "| [merged above] | Full | 200 |",
    "| [2 columns] Total | 300 |",
    "| [2 columns][merged above] | EUR |",
  ]);
});

test("a cell is not merged because the border of another one is somewhere else", async (t) => {
  const cell = (text, columns) => `<w:tc><w:tcPr><w:gridSpan w:val="${columns}"/></w:tcPr>${p(text)}</w:tc>`;
  const body = `<w:tbl>
    <w:tr>${cell("a", 1)}${cell("b", 3)}${cell("c", 1)}</w:tr>
    <w:tr>${cell("d", 2)}${cell("e", 1)}${cell("f", 2)}</w:tr>
    <w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr>${cell("g", 4)}</w:tr></w:tbl>`;
  assert.deepEqual(await contentOf(t, makeWord(body)), ["| a | b | c |", "| d | e | f |", "| [2 columns] g |"]);
});

test("marks tracked changes", async (t) => {
  const body = `<w:p><w:r><w:t>in </w:t></w:r><w:del w:id="1"><w:r><w:delText>30</w:delText></w:r></w:del>
    <w:ins w:id="2"><w:r><w:t>14</w:t></w:r></w:ins><w:r><w:t> days</w:t></w:r></w:p>`;
  assert.deepEqual(await contentOf(t, makeWord(body)), ["in [-30-]{+14+} days"]);
});

test("shows a deleted paragraph mark, which joins two paragraphs", async (t) => {
  const mark = '<w:rPr><w:del w:id="1"/></w:rPr>';
  const moved = '<w:rPr><w:moveFrom w:id="1"/></w:rPr>';
  const deleted = `<w:p><w:pPr>${mark}</w:pPr><w:del w:id="2"><w:r><w:delText>Old.</w:delText></w:r></w:del></w:p>`;
  const body = [p("One", mark), p("two"), deleted, `<w:p><w:pPr>${mark}</w:pPr></w:p>`, p("Three", moved)].join("");
  assert.deepEqual(await contentOf(t, makeWord(body)), ["One[-¶-]", "two", "[-Old.¶-]", "[-¶-]", "Three[-¶-]"]);
});

test("shows a new paragraph mark, which cuts a paragraph in two", async (t) => {
  const mark = '<w:rPr><w:ins w:id="1"/></w:rPr>';
  const moved = '<w:rPr><w:moveTo w:id="1"/></w:rPr>';
  const both = '<w:rPr><w:ins w:id="1"/><w:del w:id="2"/></w:rPr>';
  const added = `<w:p><w:pPr>${mark}</w:pPr><w:ins w:id="2"><w:r><w:t>New.</w:t></w:r></w:ins></w:p>`;
  const body = [
    p("One", mark),
    p("two"),
    added,
    `<w:p><w:pPr>${mark}</w:pPr></w:p>`,
    p("Three", moved),
    p("Four", both),
  ];
  assert.deepEqual(await contentOf(t, makeWord(body.join(""))), [
    "One{+¶+}",
    "two",
    "{+New.¶+}",
    "{+¶+}",
    "Three{+¶+}",
    "Four[-¶-]",
  ]);
});

test("a table row that is new or deleted is one change, without the marks of its paragraphs", async (t) => {
  const table = (change) => {
    const cell = `<w:tc>${p("a", `<w:rPr>${change}</w:rPr>`)}</w:tc>`;
    const row = (properties) => `<w:tr><w:trPr>${properties}</w:trPr>${cell}</w:tr>`;
    return `<w:tbl>${row(change)}${row("")}</w:tbl>`;
  };
  assert.deepEqual(await contentOf(t, makeWord(table('<w:del w:id="1"/>'))), ["[-| a |-]", "| a[-¶-] |"]);
  assert.deepEqual(await contentOf(t, makeWord(table('<w:ins w:id="1"/>'))), ["{+| a |+}", "| a{+¶+} |"]);
});

test("shows links, notes, comments, headers and images", async (t) => {
  const body = `<w:p><w:hyperlink r:id="rId1"><w:r><w:t>site</w:t></w:r></w:hyperlink>
    <w:r><w:footnoteReference w:id="2"/><w:commentReference w:id="0"/>
    <w:drawing><a:blip xmlns:a="urn:a" r:embed="rId5"/></w:drawing></w:r></w:p>`;
  const links = {
    rId1: ["hyperlink", "https://example.com/?a=1&amp;b=2"],
    rId2: ["footnotes", "footnotes.xml"],
    rId3: ["comments", "comments.xml"],
    rId4: ["header", "header1.xml"],
    rId5: ["image", "media/image1.png"],
    rId6: ["footer", "footer1.xml"],
  };
  const separator = `<w:footnote w:id="0" w:type="separator">${p("no")}</w:footnote>`;
  const parts = {
    "word/footnotes.xml": wordXml("footnotes", `${separator}<w:footnote w:id="2">${p(" A note")}</w:footnote>`),
    "word/comments.xml": wordXml(
      "comments",
      `<w:comment w:id="0" w:author="Ann">${p("Why?")}${p("Really")}</w:comment>`,
    ),
    "word/header1.xml": wordXml("hdr", p("Draft")),
    "word/footer1.xml": wordXml("ftr", p("")),
    "word/media/image1.png": "image",
  };
  assert.deepEqual(await contentOf(t, makeWord(body, links, parts)), [
    "[site](https://example.com/?a=1&b=2)[footnote][comment][image.png 6105d6cc]",
    "",
    "== Comments (word/comments.xml)",
    "[comment] Ann: Why?",
    "Really",
    "",
    "== Footnotes (word/footnotes.xml)",
    "[footnote] A note",
    "",
    "== Header (word/header1.xml)",
    "Draft",
  ]);
});

test("shows notes and comments in the order of the text, and without the number that a new one changes", async (t) => {
  const mark = (name, id) => `<w:r><w:${name}Reference w:id="${id}"/></w:r>`;
  const words = (text) => `<w:r><w:t>${text}</w:t></w:r>`;
  const body = `<w:p>${words("One")}${mark("footnote", 7)}${mark("comment", 5)}${mark("endnote", 9)}</w:p>
    <w:p>${words("Two")}${mark("footnote", 3)}${mark("comment", 4)}${mark("endnote", 8)}</w:p>`;
  const note = (name, id, text) => `<w:${name} w:id="${id}" w:author="Ann">${p(text)}</w:${name}>`;
  const notes = (name, first, second) =>
    wordXml(`${name}s`, note(name, 1, "Without a mark") + note(name, second, "Of two") + note(name, first, "Of one"));
  const links = {
    rId1: ["footnotes", "footnotes.xml"],
    rId2: ["comments", "comments.xml"],
    rId3: ["endnotes", "endnotes.xml"],
  };
  const parts = {
    "word/footnotes.xml": notes("footnote", 7, 3),
    "word/comments.xml": notes("comment", 5, 4),
    "word/endnotes.xml": notes("endnote", 9, 8),
  };
  assert.deepEqual(await contentOf(t, makeWord(body, links, parts)), [
    "One[footnote][comment][endnote]",
    "Two[footnote][comment][endnote]",
    "",
    "== Comments (word/comments.xml)",
    "[comment] Ann: Of one",
    "[comment] Ann: Of two",
    "[comment] Ann: Without a mark",
    "",
    "== Endnotes (word/endnotes.xml)",
    "[endnote] Of one",
    "[endnote] Of two",
    "[endnote] Without a mark",
    "",
    "== Footnotes (word/footnotes.xml)",
    "[footnote] Of one",
    "[footnote] Of two",
    "[footnote] Without a mark",
  ]);
});

test("shows where a link goes, also if it is a field", async (t) => {
  const sign = (type) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const field = (code, result, tag = "instrText") =>
    `<w:p>${sign("begin")}<w:r><w:${tag}> ${code} </w:${tag}></w:r>${sign("separate")}${result}${sign("end")}</w:p>`;
  const words = (text) => `<w:r><w:t>${text}</w:t></w:r>`;
  const picture = `<w:r><mc:AlternateContent><mc:Choice><w:drawing/></mc:Choice><mc:Fallback><w:pict/></mc:Fallback>
    </mc:AlternateContent></w:r>`;
  const body = [
    `<w:p><w:hyperlink r:id="rId1" w:anchor="end">${words("whole")}</w:hyperlink></w:p>`,
    field('HYPERLINK "https://example.com/a" \\l "top" \\t "_blank"', words("in ") + words("pieces")),
    `<w:p><w:fldSimple w:instr=' HYPERLINK "https://example.com/b" '>${words("simple")}</w:fldSimple></w:p>`,
    field('HYPERLINK \\l "_Toc1"', words("inside the document")),
    field('HYPERLINK "https://example.com/c"', picture),
    field('HYPERLINK "https://example.com/d"', ""),
    field(
      'HYPERLINK "https://example.com/e"',
      '<w:del w:id="1"><w:r><w:delText>old</w:delText></w:r></w:del>',
      "delInstrText",
    ),
  ];
  const links = { rId1: ["hyperlink", "https://example.com/"] };
  assert.deepEqual(await contentOf(t, makeWord(body.join(""), links)), [
    "[whole](https://example.com/#end)",
    "[in pieces](https://example.com/a#top)",
    "[simple](https://example.com/b)",
    "inside the document",
    "[](https://example.com/c)",
    "",
    "[-[old](https://example.com/e)-]",
  ]);
});

test("shows a text box once, after its paragraph", async (t) => {
  const box = `<w:drawing><w:txbxContent>${p("Box")}</w:txbxContent></w:drawing>`;
  const body = `<w:p><w:r><w:t>Before</w:t></w:r><w:r><mc:AlternateContent>
    <mc:Choice>${box}</mc:Choice><mc:Fallback>${box}</mc:Fallback></mc:AlternateContent></w:r><w:r><w:t> after</w:t></w:r></w:p>`;
  assert.deepEqual(await contentOf(t, makeWord(body)), ["Before after", "Box"]);
});

test("reads the Strict variant and other prefixes", async (t) => {
  const parts = wordParts("");
  parts["word/document.xml"] =
    '<document xmlns="http://purl.oclc.org/ooxml/wordprocessingml/main"><body><p><r><t>Strict</t></r></p></body></document>';
  assert.deepEqual(await contentOf(t, makeZip(parts)), ["Strict"]);
});

test("lists each part, so a change of style is visible", async (t) => {
  const convertWith = async (color) => {
    const { text } = await convertBytes(t, makeWord(p("Same"), {}, { "word/theme.xml": `<a>${color}</a>` }));
    return text.split("\n");
  };
  const [red, blue] = [await convertWith("red"), await convertWith("blu")];
  const changed = red.filter((line, index) => line !== blue[index]).map((line) => line.split(" ")[0]);
  assert.deepEqual(changed.slice(0, 1), ["word/theme.xml"]);
  assert.equal(changed.length, 2);
  assert.match(
    red.find((line) => line.startsWith("word/theme.xml")),
    /^word\/theme\.xml 10 bytes [\da-f]{16}$/,
  );
});

const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006";

function wordWithProperties(core, added = "") {
  const links = [
    ["r1", `${OFFICE}/relationships/officeDocument`, "word/document.xml"],
    ["r2", `${PACKAGE}/relationships/metadata/core-properties`, "/docProps/core.xml"],
    ["r3", `${OFFICE}/relationships/extended-properties`, "docProps/app.xml"],
    ["r4", `${OFFICE}/relationships/custom-properties`, "docProps/custom.xml"],
  ].map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`);
  return makeZip({
    ...wordParts(p("Text")),
    "_rels/.rels": `<Relationships xmlns="${PACKAGE}/relationships">${links.join("")}</Relationships>`,
    "docProps/core.xml": core,
    "docProps/app.xml": `<Properties xmlns="${OFFICE}/extended-properties"><Pages>3</Pages><Company>Acme</Company></Properties>`,
    "docProps/custom.xml": `<Properties xmlns="${OFFICE}/custom-properties">${added}</Properties>`,
  });
}

test("shows the properties, but not the ones that change on every save", async (t) => {
  const core = `<c:coreProperties xmlns:c="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:creator>Ann</dc:creator><dc:title>Terms</dc:title><dc:subject/><dc:description>One
    == Two</dc:description><c:revision>7</c:revision><c:lastModifiedBy>Bob</c:lastModifiedBy></c:coreProperties>`;
  const added = `<property name="Client"><v:lpwstr xmlns:v="${OFFICE}/docPropsVTypes">Acme &amp; Co</v:lpwstr></property>`;
  assert.deepEqual(await contentOf(t, wordWithProperties(core, added)), [
    "Text",
    "",
    "== Properties",
    "Title: Terms",
    "Author: Ann",
    "Company: Acme",
    "Description: One<br>== Two",
    "Client (custom): Acme & Co",
  ]);
});

test("does not take what Office says about the file for a property of its author", async (t) => {
  const property = (name, value) =>
    `<property name="${name}"><v:lpwstr xmlns:v="${OFFICE}/docPropsVTypes">${value}</v:lpwstr></property>`;
  const customOf = async (...properties) => {
    const lines = await contentOf(t, wordWithProperties("<c/>", properties.map((pair) => property(...pair)).join("")));
    return lines.filter((line) => line.includes("(custom)"));
  };
  const byLibreOffice = [
    ["AppVersion", "16.0000"],
    ["DocSecurity", "0"],
    ["HyperlinksChanged", "false"],
    ["LinksUpToDate", "0"],
    ["ScaleCrop", "0"],
    ["ShareDoc", "0"],
  ];
  assert.deepEqual(await customOf(...byLibreOffice), []);
  // An author can use the same names, or ones that every object of JavaScript has.
  assert.deepEqual(await customOf(["AppVersion", "2.6"], ["DocSecurity", "secret"], ["constructor", "Ann"]), [
    "AppVersion (custom): 2.6",
    "DocSecurity (custom): secret",
    "constructor (custom): Ann",
  ]);
});

test("still shows the text if the properties are damaged", async (t) => {
  const lines = await contentOf(t, wordWithProperties("<broken"));
  assert.deepEqual(lines.slice(0, 3), ["Text", "", "== Properties"]);
  assert.match(lines[3], /^\(not shown: .+\)$/);
});

const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
const drawingXml = (kind, root, content) =>
  `<x:${root} xmlns:x="${DRAWING}/${kind}" xmlns:a="${DRAWING}/main">${content}</x:${root}>`;
const words = (...lines) => lines.map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join("");
const drawing = (id, name = "id") =>
  `<w:p><w:r><w:drawing><c r:${name}="${id}"/></w:drawing></w:r><w:r><w:t> after</w:t></w:r></w:p>`;

test("shows the text and the values of a chart after its paragraph", async (t) => {
  const points = (...values) =>
    values.map((value, index) => (value === "" ? "" : `<x:pt idx="${index}"><x:v>${value}</x:v></x:pt>`)).join("");
  const series = (name, values, rest = "") =>
    `<x:ser><x:tx><x:strRef><x:strCache>${points(name)}</x:strCache></x:strRef></x:tx>${rest}
     <x:cat><x:strRef><x:strCache>${points("North", "South")}</x:strCache></x:strRef></x:cat>
     <x:val><x:numRef><x:f>A1</x:f><x:numCache>${points(...values)}</x:numCache></x:numRef></x:val></x:ser>`;
  const groups = `<x:cat><x:multiLvlStrRef><x:multiLvlStrCache><x:lvl>${points("a", "b")}</x:lvl><x:lvl>${points("G")}</x:lvl>
    </x:multiLvlStrCache></x:multiLvlStrRef></x:cat>`;
  const chart = `<x:chart><x:title><x:tx><x:rich>${words("Sales")}</x:rich></x:tx></x:title><x:plotArea>
    <x:barChart><x:grouping val="percentStacked"/>${series("2023", ["1.50", "2"])}${series("2024", ["", "0.30000000000000004"], `<x:dLbls>${words("Best")}</x:dLbls>`)}</x:barChart>
    <x:scatterChart><x:ser><x:tx><x:v>Dots</x:v></x:tx>${groups}<x:yVal><x:numLit>${points("5", "6")}</x:numLit></x:yVal></x:ser></x:scatterChart>
    <x:catAx/><x:valAx><x:title>${words("Euros")}</x:title><x:scaling><x:max val="10"/></x:scaling></x:valAx>
    </x:plotArea></x:chart>`;
  const parts = {
    "word/charts/chart1.xml": drawingXml("chart", "chartSpace", chart),
    "word/charts/chart2.xml": "<broken",
  };
  const links = { rId1: ["chart", "charts/chart1.xml"], rId2: ["chart", "charts/chart2.xml"] };
  assert.deepEqual(await contentOf(t, makeWord(drawing("rId1") + drawing("rId2"), links, parts)), [
    "[chart.xml] after",
    "  Sales",
    "  2023 (bar, 100% stacked): North = 1.5 | South = 2",
    "  2024 (bar, 100% stacked): South = 0.3",
    "  Best",
    "  Dots (scatter): G / a = 5 | G / b = 6",
    "  [y axis] Euros, up to 10",
    "[chart.xml] after",
    "  (not shown: its XML is damaged)",
  ]);
});

test("shows the text of SmartArt as a list", async (t) => {
  const point = (id, text, type = "node") =>
    `<x:pt modelId="${id}" type="${type}"><x:t>${text ? words(...text) : "<a:p/>"}</x:t></x:pt>`;
  const link = (from, to, order, type = "") => `<x:cxn ${type} srcId="${from}" destId="${to}" srcOrd="${order}"/>`;
  const list = [
    point(0, null, "doc"),
    point(1, ["Boss"]),
    point(2, ["Second", "line"]),
    point(3, ["First"]),
    point(4, null, "sibTrans"),
    point(5, ["Loose"]),
  ];
  const order = [link(0, 1, 0), link(1, 2, 1), link(1, 3, 0), link(3, 1, 0), link(2, 5, 0, 'type="presOf"')];
  const content = `<x:ptLst>${list.join("")}</x:ptLst><x:cxnLst>${order.join("")}</x:cxnLst>`;
  const parts = { "word/diagrams/data1.xml": drawingXml("diagram", "dataModel", content) };
  assert.deepEqual(
    await contentOf(t, makeWord(drawing("rId1", "dm"), { rId1: ["diagramData", "diagrams/data1.xml"] }, parts)),
    ["[data.xml] after", "  - Boss", "    - First", "    - Second<br>line", "  - Loose"],
  );
});

const run = (text, properties = "") => `<w:r><w:rPr>${properties}</w:rPr><w:t>${text}</w:t></w:r>`;
const paragraph = (runs, properties = "") => `<w:p><w:pPr>${properties}</w:pPr>${runs}</w:p>`;
const STYLES = `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:sz w:val="22"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="N"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 1"/><w:basedOn w:val="N"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Q"><w:name w:val="Quote"/><w:basedOn w:val="N"/><w:rPr><w:i/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="T"><w:name w:val="toc 1"/></w:style>
  <w:style w:type="character" w:styleId="E"><w:name w:val="Emphasis"/><w:rPr><w:i/></w:rPr></w:style>
  <w:style w:type="character" w:styleId="L"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
  <w:style w:type="table" w:styleId="G"><w:name w:val="Grid 1"/><w:pPr><w:spacing w:after="0"/></w:pPr>
    <w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr></w:style>`;
const THEME = `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:fontScheme>
  <a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
const NUMBERING = `<w:abstractNum w:abstractNumId="7"><w:lvl w:ilvl="0"><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num>`;

async function formatsOf(t, body, links = {}, parts = {}) {
  const all = {
    s1: ["styles", "styles.xml"],
    s2: ["theme", "theme.xml"],
    s3: ["numbering", "numbering.xml"],
    ...links,
  };
  const files = {
    "word/styles.xml": wordXml("styles", STYLES),
    "word/theme.xml": THEME,
    "word/numbering.xml": wordXml("numbering", NUMBERING),
    ...parts,
  };
  const lines = await contentOf(t, makeWord(body, all, files));
  const from = lines.indexOf("== Formats");
  return from < 0 ? [] : lines.slice(from + 1, lines.indexOf("", from));
}

test("shows the formats that are not in the style, apart from the text", async (t) => {
  const body =
    paragraph(run("Terms", '<w:b/><w:bCs/><w:sz w:val="28"/>'), '<w:jc w:val="center"/>') +
    paragraph(run("Payment is due in ") + run("14 days", "<w:b/>") + run(" or ") + run("less", "<w:b/>") + run(".")) +
    paragraph(
      run("Read the whole contract before you sign. ") +
        run("Nothing else is valid.", '<w:color w:val="ff0000"/><w:u w:val="single"/>'),
    ) +
    paragraph(run("H") + run("2", '<w:vertAlign w:val="subscript"/>') + run("O")) +
    paragraph(run("Both sides", "<w:i/>"), '<w:ind w:left="720"/><w:spacing w:line="360" w:lineRule="auto"/>') +
    paragraph(run("sign", "<w:i/>"), '<w:ind w:left="720"/>');
  assert.deepEqual(await formatsOf(t, body), [
    '"Terms": align center, 14 pt, bold',
    '"14 days", "less" in "Payment is due in 14 days or less.": bold',
    '"Nothing else is valid": underline single, color FF0000',
    '"2" in "H2O": subscript',
    '"Both sides" to "sign": indent left 36 pt, italic',
    '"Both sides": line 1.5',
  ]);
});

test("does not show what Word writes on its own", async (t) => {
  const field = (code, result) =>
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>
     ${run(result, "<w:noProof/>")}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const same =
    '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial" w:eastAsia="SimSun"/><w:sz w:val="22"/><w:szCs w:val="30"/><w:color w:val="000000"/>';
  const written =
    '<w:noProof/><w:lang w:val="en-IE"/><w:kern w:val="2"/><w:webHidden/><w:b w:val="0"/><w:rPrChange w:id="1"><w:rPr><w:b/></w:rPr></w:rPrChange>';
  const body =
    `<w:p w:rsidR="00A1"><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/><w:jc w:val="left"/><w:rPr><w:b/></w:rPr></w:pPr>
     ${run("One ", same)}<w:proofErr w:type="spellStart"/>${run("wo", written)}${run(" ", "<w:b/>")}${run("rd", '<w:rtl w:val="0"/>')}${run(".", "<w:b/>")}</w:p>` +
    paragraph(run("Heading", "<w:b/>"), '<w:pStyle w:val="H"/>') +
    paragraph(
      run("Item"),
      '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:ind w:left="720" w:hanging="360"/>',
    ) +
    paragraph(
      run("Heading 3", '<w:sz w:val="40"/>'),
      '<w:pStyle w:val="T"/><w:tabs><w:tab w:val="right" w:pos="9000"/></w:tabs>',
    ) +
    paragraph(run("site", '<w:rStyle w:val="L"/>')) +
    paragraph(run(" ", "<w:b/>"), '<w:jc w:val="center"/>');
  assert.deepEqual(await formatsOf(t, body), []);
  // The number of a page changes when the text does.
  assert.deepEqual(await formatsOf(t, paragraph(field("PAGE", "12"), '<w:jc w:val="center"/>')), [
    '"[number]": align center',
  ]);
});

test("shows styles, and what a style of words says over the one of the paragraph", async (t) => {
  const body =
    paragraph(
      run("To be ") + run("or", '<w:rStyle w:val="E"/>') + run(" not", '<w:i w:val="0"/>'),
      '<w:pStyle w:val="Q"/>',
    ) + paragraph(run("Big", '<w:sz w:val="40"/>') + run(" title", '<w:b w:val="0"/>'), '<w:pStyle w:val="H"/>');
  assert.deepEqual(await formatsOf(t, body), [
    '"To be or not": style Quote',
    '"or" in "To be or not": style Emphasis',
    '"not" in "To be or not": not italic',
    '"Big": 20 pt',
    '"title" in "Big title": not bold',
  ]);
});

test("says once what most of the text has", async (t) => {
  const arial = '<w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>';
  const body = Array.from({ length: 12 }, (_, index) =>
    index === 3
      ? paragraph(run("Not like ", arial) + run("the others", '<w:sz w:val="30"/>'))
      : paragraph(run(`Line ${index}`, arial), index === 5 ? "" : '<w:jc w:val="both"/>'),
  );
  assert.deepEqual(await formatsOf(t, body.join("")), [
    "Most text in Normal: align justify, font Arial",
    '"Not like the others": align left',
    '"the others" in "Not like the others": font Calibri, 15 pt',
    '"Line 5": align left',
  ]);
});

test("shows the formats of tables", async (t) => {
  const cell = (text, properties = "", fill = "") =>
    `<w:tc><w:tcPr>${fill}</w:tcPr>${paragraph(run(text, properties), '<w:spacing w:after="0"/>')}</w:tc>`;
  const fill = '<w:shd w:val="clear" w:color="auto" w:fill="d9d9d9"/>';
  const body = `<w:tbl><w:tblPr><w:tblStyle w:val="G"/></w:tblPr>
    <w:tr>${cell("Service", "", fill)}${cell("Price", '<w:b w:val="0"/>', fill)}</w:tr><w:tr>${cell("Support")}${cell("200")}</w:tr></w:tbl>`;
  // The style says that the first row is bold, so it matters that this is not.
  assert.deepEqual(await formatsOf(t, body), [
    '"Service" to "200": table style Grid 1',
    '"Service" to "Price": cell fill D9D9D9',
    '"Price": not bold',
  ]);
});

test("uses the font, size and bold of each script", async (t) => {
  const fonts =
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="SimSun" w:cs="Tahoma"/><w:szCs w:val="40"/><w:bCs/>';
  const body =
    paragraph(run("Año 日本 ✔", fonts)) +
    paragraph(run("עברית", `${fonts}<w:rtl/>`), "<w:bidi/>") +
    paragraph(run("日本", '<w:rFonts w:ascii="Arial"/>'));
  assert.deepEqual(await formatsOf(t, body), [
    '"Año 日本 ✔": font Arial, eastAsia font SimSun',
    '"עברית": right to left, font Tahoma, 20 pt, bold',
  ]);
});

test("shows the size and margins of the pages in one line", async (t) => {
  const page = (width, height, left, rest = "") => `<w:sectPr><w:pgSz w:w="${width}" w:h="${height}"/>
    <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="${left}" w:header="708" w:footer="708" w:gutter="0"/>${rest}</w:sectPr>`;
  const body =
    paragraph(run("One")) +
    paragraph(run("end"), page(11906, 16838, 1440)) +
    paragraph(run("Two"), page(11909, 16834, 1440)) +
    paragraph(run("Annex")) +
    page(16838, 11906, 1701, '<w:cols w:num="2"/><w:titlePg/>');
  assert.deepEqual(await formatsOf(t, body), [
    "Page: A4, margins 2.54 cm, header 1.25 cm, footer 1.25 cm",
    'Page from "Annex": A4 landscape, margins top 2.54 cm, bottom 2.54 cm, left 3 cm, right 2.54 cm, header 1.25 cm, footer 1.25 cm, 2 columns, different first page',
  ]);
});

test("shows the formats of headers, and the ones it can if a part is damaged", async (t) => {
  const header = {
    "word/header1.xml": wordXml("hdr", paragraph(run("Draft", "<w:caps/>"))),
    "word/theme.xml": "<broken",
  };
  assert.deepEqual(await formatsOf(t, paragraph(run("Text", "<w:caps/>")), { h: ["header", "header1.xml"] }, header), [
    '"Text": all caps',
    '"Draft": all caps',
  ]);
});

test("shows equations in one line, without losing their shape", async (t) => {
  const run = (text) => `<m:r><m:t>${text}</m:t></m:r>`;
  // One element with its settings and parts, such as { num: "a", den: "b" } for a division.
  const shape = (name, parts, settings = "") => {
    const content = Object.entries(parts).map(([part, text]) => {
      return [text].flat().map((item) => `<m:${part}>${item.startsWith("<") ? item : run(item)}</m:${part}>`);
    });
    return `<m:${name}><m:${name}Pr>${settings}</m:${name}Pr>${content.flat().join("")}</m:${name}>`;
  };
  const square = shape("sSup", { e: "x", sup: "2" });
  const row = (...cells) => `<m:e>${cells.map(run).join("</m:e><m:e>")}</m:e>`;
  const equations = {
    "a/b": shape("f", { num: "a", den: "b" }),
    "(a+b)/12": shape("f", { num: "a+b", den: "12" }),
    "n¦k": shape("f", { num: "n", den: "k" }, '<m:type m:val="noBar"/>'),
    "(x^2)/(y_1)": shape("f", { num: square, den: shape("sSub", { e: "y", sub: "1" }) }),
    "a_(i+1)^2": shape("sSubSup", { e: "a", sub: "i+1", sup: "2" }),
    "_1^2C": shape("sPre", { sub: "1", sup: "2", e: "C" }),
    "√(x^2)": shape("rad", { deg: "<m:ctrlPr/>", e: square }),
    "√[3](x)": shape("rad", { deg: "3", e: "x" }),
    "∑_(i=1)^n i": shape("nary", { sub: "i=1", sup: "n", e: "i" }, '<m:chr m:val="∑"/>'),
    "∫ x": shape("nary", { sub: "<m:ctrlPr/>", sup: "<m:ctrlPr/>", e: "x" }),
    "(a|b)": shape("d", { e: ["a", "b"] }),
    "x\u0302": shape("acc", { e: "x" }),
    "(AB)\u20d7": shape("acc", { e: "AB" }, '<m:chr m:val="\u20d7"/>'),
    "x\u0307\u0302^2": shape("sSup", {
      e: shape("acc", { e: shape("acc", { e: "x" }, '<m:chr m:val="\u0307"/>') }),
      sup: "2",
    }),
    "y\u0305": shape("bar", { e: "y" }, '<m:pos m:val="top"/>'),
    "y\u0332": shape("bar", { e: "y" }),
    "{a": shape("d", { e: "a" }, '<m:begChr m:val="{"/><m:endChr m:val=""/>'),
    "lim_(x→0) f": shape("func", { fName: shape("limLow", { e: "lim", lim: "x→0" }), e: "f" }),
    "x=1; y=2": shape("eqArr", { e: ["x=1", "y=2"] }),
    "[1, 0; 0, 1]": `<m:m><m:mr>${row("1", "0")}</m:mr><m:mr>${row("0", "1")}</m:mr></m:m>`,
  };
  const math = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
  const body = Object.values(equations).map((equation) => `<w:p><m:oMath ${math}>${equation}</m:oMath></w:p>`);
  assert.deepEqual(await contentOf(t, makeWord(body.join(""))), Object.keys(equations));
});

test("shows what somebody chose in the check boxes and lists of old forms", async (t) => {
  const field = (data) =>
    `<w:p><w:r><w:t xml:space="preserve">Paid: </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:name w:val="F"/>${data}</w:ffData></w:fldChar></w:r>
     <w:r><w:instrText> FORM </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  const box = (content) => field(`<w:checkBox><w:sizeAuto/>${content}</w:checkBox>`);
  const list = (content) =>
    field(`<w:ddList>${content}<w:listEntry w:val="By card"/><w:listEntry w:val="In cash"/></w:ddList>`);
  const body = [
    box('<w:default w:val="0"/><w:checked/>'),
    box('<w:default w:val="1"/><w:checked w:val="0"/>'),
    box('<w:default w:val="1"/>'),
    box(""),
    list('<w:result w:val="1"/>'),
    list(""),
    field("<w:textInput/>"),
  ].join("");
  assert.deepEqual(await contentOf(t, makeWord(body)), [
    "Paid: ☒",
    "Paid: ☐",
    "Paid: ☒",
    "Paid: ☐",
    "Paid: In cash",
    "Paid: By card",
    "Paid: ",
  ]);
});

test("shows a word in the place of the numbers of pages, which change when the text moves", async (t) => {
  const sign = (type) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const words = (text) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const field = (code, result) =>
    `${sign("begin")}<w:r><w:instrText> ${code} </w:instrText></w:r>${sign("separate")}${result}${sign("end")}`;
  const body = [
    `<w:p>${sign("begin")}<w:r><w:instrText>TOC</w:instrText></w:r>${sign("separate")}${words("Terms ")}${field("PAGEREF _Toc1 \\h", words("12"))}</w:p>`,
    `<w:p>${words("Payment ")}${field("PAGEREF _Toc2 \\h", words("x") + words("iv"))}</w:p>`,
    `<w:p>${words("Notes ")}${field("PAGEREF _Toc3 \\h", words("No bookmark"))}${sign("end")}</w:p>`,
    `<w:p>${words("Year ")}${field("QUOTE 2026", words("2026"))}</w:p>`,
  ];
  const footer = `<w:p>${words("Page ")}<w:fldSimple w:instr=" PAGE ">${words("3")}</w:fldSimple>${words(" of ")}${field("NUMPAGES", words("9"))}</w:p>`;
  const file = makeWord(
    body.join(""),
    { rId1: ["footer", "footer1.xml"] },
    { "word/footer1.xml": wordXml("ftr", footer) },
  );
  assert.deepEqual(await contentOf(t, file), [
    "Terms [number]",
    "Payment [number]",
    "Notes No bookmark",
    "Year 2026",
    "",
    "== Footer (word/footer1.xml)",
    "Page [number] of [number]",
  ]);
});
