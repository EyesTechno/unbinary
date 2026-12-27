import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeZip, relationshipsXml } from "../helpers.js";

const NAMESPACES = Object.entries({
  p: "http://schemas.openxmlformats.org/presentationml/2006/main",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  p188: "http://schemas.microsoft.com/office/powerpoint/2018/8/main",
})
  .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
  .join(" ");
const xml = (root, content, attributes = "") => `<${root} ${NAMESPACES} ${attributes}>${content}</${root}>`;

const run = (text, properties = "") => `<a:r><a:rPr>${properties}</a:rPr><a:t>${text}</a:t></a:r>`;
const p = (text, level = 0) => `<a:p><a:pPr lvl="${level}"/>${text.startsWith("<") ? text : run(text)}</a:p>`;
const shape = (content, type = "body") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="1"/><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody>${content}</p:txBody></p:sp>`;
const slide = (shapes, attributes) => xml("p:sld", `<p:cSld><p:spTree>${shapes}</p:spTree></p:cSld>`, attributes);
const NUMBER = p('<a:fld type="slidenum"><a:t>7</a:t></a:fld>');

// Each slide is [its XML, its links]. They are in the file in the opposite order.
function makePowerPoint(slides, { links = {}, parts = {} } = {}) {
  const files = {
    "_rels/.rels": relationshipsXml({ rId1: ["officeDocument", "ppt/presentation.xml"] }),
    ...parts,
  };
  const ids = slides.map(([content, slideLinks = {}], index) => {
    const name = `slide${slides.length - index}.xml`;
    files[`ppt/slides/${name}`] = content;
    files[`ppt/slides/_rels/${name}.rels`] = relationshipsXml(slideLinks);
    links[`s${index}`] = ["slide", `slides/${name}`];
    return `<p:sldId id="${index}" r:id="s${index}"/>`;
  });
  files["ppt/presentation.xml"] = xml("p:presentation", `<p:sldIdLst>${ids.join("")}</p:sldIdLst>`);
  files["ppt/_rels/presentation.xml.rels"] = relationshipsXml(links);
  return makeZip(files);
}

test("shows the text of each slide, in the order of the presentation", async (t) => {
  const first = slide(shape(p("Point") + p("Detail", 1)) + shape(p("Plan"), "title") + shape(NUMBER, "sldNum"));
  const group = `<p:grpSp>${shape(p(`${run("a")}<a:br/>${run("b")}`))}</p:grpSp>${shape(p(""))}`;
  assert.deepEqual(await contentOf(t, makePowerPoint([[first], [slide(group, 'show="0"')]])), [
    "== Slide: Plan",
    "Point",
    "  Detail",
    "",
    "== Slide (hidden)",
    "a",
    "b",
  ]);
});

test("says which cells of a table are merged", async (t) => {
  const cell = (text, merge = "") => `<a:tc ${merge}><a:txBody>${p(text)}</a:txBody></a:tc>`;
  const rows = [
    cell("a", 'rowSpan="2"') + cell("b") + cell("c"),
    cell("", 'vMerge="1"') + cell("d") + cell("e"),
    cell("Total", 'gridSpan="2"') + cell("", 'hMerge="1"') + cell("f"),
    cell("g", 'gridSpan="2"') + cell("left", 'hMerge="1"') + cell("h"),
  ];
  const table = `<p:graphicFrame><a:graphic><a:tbl>${rows.map((row) => `<a:tr>${row}</a:tr>`).join("")}</a:tbl></a:graphic></p:graphicFrame>`;
  assert.deepEqual(await contentOf(t, makePowerPoint([[slide(table)]])), [
    "== Slide",
    "| a | b | c |",
    "| [merged above] | d | e |",
    "| [2 columns] Total | f |",
    "| g | left | h |",
  ]);
});

test("shows tables, images and links", async (t) => {
  const cell = (content) => `<a:tc><a:txBody>${content}</a:txBody></a:tc>`;
  const table = `<p:graphicFrame><a:graphic><a:tbl><a:tr>${cell(p("a") + p("b"))}${cell(p("c"))}</a:tr></a:tbl></a:graphic></p:graphicFrame>`;
  const image = '<p:pic><p:blipFill><a:blip r:embed="rId1"/></p:blipFill></p:pic>';
  const link = '<a:hlinkClick r:id="rId2"/>';
  const text = shape(
    p(`${run("See ")}${run("the ", link)}${run("site", link)}`) + p('<a:fld type="datetime1"><a:t>1/1</a:t></a:fld>'),
  );
  const links = { rId1: ["image", "../media/image1.png"], rId2: ["hyperlink", "https://example.com/"] };
  assert.deepEqual(await contentOf(t, makePowerPoint([[slide(table + image + text), links]])), [
    "== Slide",
    "| a<br>b | c |",
    "[ppt/media/image1.png]",
    "See [the site](https://example.com/)",
    "[date]",
  ]);
});

test("shows a shape once if it has another version for older programs", async (t) => {
  const twice = `<mc:AlternateContent><mc:Choice>${shape(p("New"))}</mc:Choice><mc:Fallback>${shape(p("Old"))}</mc:Fallback></mc:AlternateContent>`;
  assert.deepEqual(await contentOf(t, makePowerPoint([[slide(twice)]])), ["== Slide", "New"]);
});

test("shows notes and both kinds of comments", async (t) => {
  const links = {
    rId1: ["comments", "../comments/old.xml"],
    rId2: ["comments", "../comments/new.xml"],
    rId3: ["notesSlide", "../notesSlides/notes1.xml"],
  };
  const parts = {
    "ppt/commentAuthors.xml": xml("p:cmAuthorLst", '<p:cmAuthor id="0" name="Ann"/>'),
    "ppt/authors.xml": xml("p188:authorLst", '<p188:author id="{B}" name="Bob"/>'),
    "ppt/comments/old.xml": xml("p:cmLst", '<p:cm authorId="0"><p:text>Why?</p:text></p:cm>'),
    "ppt/comments/new.xml": xml(
      "p188:cmLst",
      `<p188:cm authorId="{B}"><p188:replyLst><p188:reply authorId="{C}"><p188:txBody>${p("Yes")}</p188:txBody></p188:reply></p188:replyLst>
       <p188:txBody>${p("Sure?")}</p188:txBody></p188:cm>`,
    ),
    "ppt/notesSlides/notes1.xml": xml(
      "p:notes",
      `<p:cSld><p:spTree>${shape(p("Smile") + p("Wait"))}${shape(NUMBER)}</p:spTree></p:cSld>`,
    ),
  };
  const main = { rId1: ["commentAuthors", "commentAuthors.xml"], rId2: ["authors", "authors.xml"] };
  const file = makePowerPoint([[slide(shape(p("Text"))), links]], { links: main, parts });
  assert.deepEqual(await contentOf(t, file), [
    "== Slide",
    "Text",
    "[notes] Smile",
    "Wait",
    "[comment] Ann: Why?",
    "[comment] Bob: Sure?",
    "[reply] : Yes",
  ]);
});

test("keeps the name of a picture when another one takes its number", async (t) => {
  const picture = slide('<p:pic><p:blipFill><a:blip r:embed="rId1"/></p:blipFill></p:pic>');
  const linesFor = async (pictures) => {
    const slides = pictures.map((_, index) => [picture, { rId1: ["image", `../media/image${index + 1}.png`] }]);
    const parts = Object.fromEntries(pictures.map((name, index) => [`ppt/media/image${index + 1}.png`, name]));
    return (await convertBytes(t, makePowerPoint(slides, { parts }))).text.match(/^.*image.*$/gm);
  };
  const before = await linesFor(["map", "team"]);
  const after = await linesFor(["cover", "map", "team"]);
  const added = after.filter((line) => !before.includes(line));
  assert.equal(before.length, 4);
  assert.equal(added.length, 2);
  assert.match(added[0], /^\[image\.png [\da-f]{8}\]$/);
  assert.match(added[1], /^ppt\/media\/image\.png 5 bytes [\da-f]{16}$/);
});

test("says when a slide is missing", async (t) => {
  const parts = {
    "_rels/.rels": relationshipsXml({ rId1: ["officeDocument", "ppt/presentation.xml"] }),
    "ppt/presentation.xml": xml("p:presentation", '<p:sldIdLst><p:sldId r:id="rId1"/></p:sldIdLst>'),
  };
  assert.deepEqual(await contentOf(t, makeZip(parts)), ["== Slide", "(its content is missing)"]);
});

test("shows the text of charts after their name", async (t) => {
  const chart = `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ${NAMESPACES}><c:title>${p("Sales")}</c:title></c:chartSpace>`;
  const frame = '<p:graphicFrame><a:graphic><c r:id="rId1"/></a:graphic></p:graphicFrame>';
  const file = makePowerPoint([[slide(frame), { rId1: ["chart", "../charts/chart1.xml"] }]], {
    parts: { "ppt/charts/chart1.xml": chart },
  });
  assert.deepEqual(await contentOf(t, file), ["== Slide", "[chart.xml]", "  Sales"]);
});

const fill = (color) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;

test("shows only the formats that do not come from the layout, the master or the theme", async (t) => {
  const holder = (type, style) =>
    `<p:sp><p:nvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:txBody><a:lstStyle>${style}</a:lstStyle></p:txBody></p:sp>`;
  const parts = {
    "ppt/slideLayouts/layout1.xml": xml(
      "p:sldLayout",
      `<p:cSld><p:spTree>${holder("title", '<a:lvl1pPr algn="ctr"/>')}</p:spTree></p:cSld>`,
    ),
    "ppt/slideLayouts/_rels/layout1.xml.rels": relationshipsXml({
      rId1: ["slideMaster", "../slideMasters/master1.xml"],
    }),
    "ppt/slideMasters/master1.xml": xml(
      "p:sldMaster",
      `<p:cSld><p:spTree/></p:cSld><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400" b="1"/></a:lvl1pPr></p:titleStyle>
       <p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle></p:txStyles>`,
    ),
    "ppt/slideMasters/_rels/master1.xml.rels": relationshipsXml({ rId1: ["theme", "../theme/theme1.xml"] }),
    "ppt/theme/theme1.xml": xml(
      "a:theme",
      '<a:themeElements><a:fontScheme><a:minorFont><a:latin typeface="Aptos"/></a:minorFont></a:fontScheme></a:themeElements>',
    ),
  };
  const text = (content, attributes = "", inside = "") =>
    `<a:r><a:rPr ${attributes}>${inside}</a:rPr><a:t>${content}</a:t></a:r>`;
  const same = shape(
    `<a:p><a:pPr algn="ctr"/>${text("Plan", 'sz="4400" b="1" lang="en-IE" dirty="0"')}</a:p>`,
    "title",
  );
  const body = shape(
    `<a:p>${text("Pay in ")}${text("14 ", 'b="1" err="1"')}${text("days", 'b="1" lang="es-ES"')}${text(" or", "", '<a:latin typeface="Aptos"/>')}${text("less", "", fill("ff0000"))}</a:p>
     <a:p><a:pPr algn="r"/>${text("Total", 'sz="3600"')}</a:p>`,
  );
  const links = { rId1: ["slideLayout", "../slideLayouts/layout1.xml"] };
  assert.deepEqual(await contentOf(t, makePowerPoint([[slide(same + body), links]], { parts })), [
    "== Slide: Plan",
    "Pay in 14 days orless",
    "Total",
    "",
    "== Formats of the slide: Plan",
    '"14 days" in "Pay in 14 days orless": bold',
    '"less" in "Pay in 14 days orless": color FF0000',
    '"Total": align right, 36 pt',
  ]);
});

test("shows the fill of slides, shapes and cells", async (t) => {
  const box = `<p:sp><p:nvSpPr><p:nvPr/></p:nvSpPr><p:spPr>${fill("00AA00")}</p:spPr><p:txBody>${p("Box")}</p:txBody></p:sp>`;
  const cell = `<a:tc><a:txBody>${p("Cell")}</a:txBody><a:tcPr>${fill("D9D9D9")}</a:tcPr></a:tc>`;
  const table = `<p:graphicFrame><a:graphic><a:tbl><a:tr>${cell}</a:tr></a:tbl></a:graphic></p:graphicFrame>`;
  const content = xml(
    "p:sld",
    `<p:cSld><p:bg><p:bgPr>${fill("000080")}</p:bgPr></p:bg><p:spTree>${box}${table}</p:spTree></p:cSld>`,
  );
  assert.deepEqual(await contentOf(t, makePowerPoint([[content]])), [
    "== Slide",
    "Box",
    "| Cell |",
    "",
    "== Formats of the slide",
    "Background: fill 000080",
    '"Box": shape fill 00AA00',
    '"Cell": cell fill D9D9D9',
  ]);
});

test("shows equations in one line", async (t) => {
  const math = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
  const half = "<m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f>";
  const equation = `<a14:m xmlns:a14="urn:a14"><m:oMath ${math}>${half}</m:oMath></a14:m>`;
  const content = `<mc:AlternateContent><mc:Choice>${run("Half: ")}${equation}</mc:Choice></mc:AlternateContent>`;
  assert.deepEqual(await contentOf(t, makePowerPoint([[slide(shape(p(content)))]])), ["== Slide", "Half: 1/2"]);
});
