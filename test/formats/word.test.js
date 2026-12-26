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
  const file = makeWord(p("Text"), { rId1: ["styles", "styles.xml"] }, { "word/styles.xml": styles });
  assert.deepEqual(await contentOf(t, file), [
    "Text",
    "",
    "== Styles",
    "Defaults: font minorHAnsi (theme), cs font Arial, 11 pt",
    "Grid (table, based on Gone): tblInd w=0 type=dxa, border top+bottom single 0.5 pt auto, border left none, firstRow [fill FDE9D9]",
    "Normal (paragraph): line exactly 12 pt, tab left at 5 pt",
    "Title (paragraph, based on Normal): keep with next, space before 12 pt, space after 0 pt, line 1.15, indent left 36 pt, hanging 0.25 pt, " +
      "align center, bold, not italic, cs italic, color 2F5496 (theme accent1 shade BF), letter spacing -0.5 pt, 16.5 pt, underline single, kern 28",
  ]);
});

test("shows a table row in one line, with tables inside others", async (t) => {
  const cell = (content) => `<w:tc>${content}</w:tc>`;
  const inner = `<w:tbl><w:tr>${cell(p("x"))}${cell(p("y"))}</w:tr></w:tbl>`;
  const body = `<w:tbl>
    <w:tr>${cell(p("a") + p("b"))}<w:sdt><w:sdtContent>${cell(p("c"))}</w:sdtContent></w:sdt></w:tr>
    <w:tr><w:trPr><w:ins w:id="1"/></w:trPr>${cell(inner + p(""))}</w:tr></w:tbl>`;
  assert.deepEqual(await contentOf(t, makeWord(body)), ["| a<br>b | c |", "{+| | x | y |<br> |+}"]);
});

test("marks tracked changes", async (t) => {
  const body = `<w:p><w:r><w:t>in </w:t></w:r><w:del w:id="1"><w:r><w:delText>30</w:delText></w:r></w:del>
    <w:ins w:id="2"><w:r><w:t>14</w:t></w:r></w:ins><w:r><w:t> days</w:t></w:r></w:p>`;
  assert.deepEqual(await contentOf(t, makeWord(body)), ["in [-30-]{+14+} days"]);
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
    "word/comments.xml": wordXml("comments", `<w:comment w:id="0" w:author="Ann">${p("Why?")}${p("Really")}</w:comment>`),
    "word/header1.xml": wordXml("hdr", p("Draft")),
    "word/footer1.xml": wordXml("ftr", p("")),
    "word/media/image1.png": "image",
  };
  assert.deepEqual(await contentOf(t, makeWord(body, links, parts)), [
    "[site](https://example.com/?a=1&b=2)[footnote 2][comment 0][word/media/image1.png]",
    "",
    "== Comments (word/comments.xml)",
    "[comment 0] Ann: Why?",
    "Really",
    "",
    "== Footnotes (word/footnotes.xml)",
    "[footnote 2] A note",
    "",
    "== Header (word/header1.xml)",
    "Draft",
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
  assert.match(red.find((line) => line.startsWith("word/theme.xml")), /^word\/theme\.xml 10 bytes [\da-f]{16}$/);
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

test("still shows the text if the properties are damaged", async (t) => {
  const lines = await contentOf(t, wordWithProperties("<broken"));
  assert.deepEqual(lines.slice(0, 3), ["Text", "", "== Properties"]);
  assert.match(lines[3], /^\(not shown: .+\)$/);
});
