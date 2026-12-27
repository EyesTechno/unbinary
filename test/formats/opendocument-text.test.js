import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeZip } from "../helpers.js";

const NAMESPACES = ["office", "text", "table", "style"]
  .map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`)
  .concat(
    'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"',
    'xmlns:xlink="http://www.w3.org/1999/xlink"',
  )
  .concat('xmlns:dc="http://purl.org/dc/elements/1.1/"')
  .concat('xmlns:field="urn:openoffice:names:experimental:ooxml-odf-interop:xmlns:field:1.0"')
  .join(" ");
const makeText = (body, parts = {}) =>
  makeZip({
    mimetype: "application/vnd.oasis.opendocument.text",
    "content.xml": `<office:document-content ${NAMESPACES}><office:body><office:text>${body}</office:text></office:body></office:document-content>`,
    ...parts,
  });

const p = (text) => `<text:p>${text}</text:p>`;

test("shows paragraphs and headings, with the spaces that count", async (t) => {
  const body = `<text:h text:outline-level="2">Terms</text:h>
    ${p("\n  One &amp;\n  <text:span> two</text:span><text:s text:c='2'/> x<text:tab/> y<text:line-break/>z")}${p("")}`;
  assert.deepEqual(await contentOf(t, makeText(body)), ["## Terms", "One & two   x\t y", "z", ""]);
});

test("reads a document with a font that has no name", async (t) => {
  const fonts = "<office:font-face-decls><style:font-face/></office:font-face-decls>";
  const styles = `<office:document-styles ${NAMESPACES}>${fonts}</office:document-styles>`;
  assert.deepEqual(await contentOf(t, makeText(p("Text"), { "styles.xml": styles })), ["Text"]);
});

test("shows lists inside others, and headings in lists", async (t) => {
  const item = (content) => `<text:list-item>${content}</text:list-item>`;
  const inner = `<text:list>${item(p("b"))}</text:list>`;
  const body = `<text:list><text:list-header>${p("Intro")}</text:list-header>${item(p("a") + p("more") + inner)}
    ${item(`<text:list>${item('<text:h text:outline-level="1">Title</text:h>')}</text:list>`)}</text:list>`;
  assert.deepEqual(await contentOf(t, makeText(body)), ["  Intro", "- a", "  more", "  - b", "# Title"]);
});

test("says which sections are hidden, once for each line", async (t) => {
  const section = (attributes, content) => `<text:section ${attributes}>${content}</text:section>`;
  const list = `<text:list><text:list-item>${p("one")}</text:list-item></text:list>`;
  const table = `<table:table><table:table-row><table:table-cell>${p("a")}</table:table-cell></table:table-row></table:table>`;
  const heading = '<text:h text:outline-level="1">Notes</text:h>';
  const inner = section('text:display="none"', p("Deep"));
  const body = [
    p("Before"),
    section('text:display="none"', heading + p("Two<text:line-break/>lines") + p("") + list + table + inner),
    section('text:display="condition" text:is-hidden="true"', p("By a condition")),
    section('text:display="condition"', p("Its condition is false")),
    section('text:display="true"', p("Shown") + section('text:display="none"', p("Inside"))),
    p("After"),
  ].join("");
  assert.deepEqual(await contentOf(t, makeText(body)), [
    "Before",
    "[hidden] # Notes",
    "[hidden] Two",
    "[hidden] lines",
    "",
    "[hidden] - one",
    "[hidden] | a |",
    "[hidden] Deep",
    "[hidden] By a condition",
    "Its condition is false",
    "Shown",
    "[hidden] Inside",
    "After",
  ]);
});

test("shows a table row in one line, with the repeated ones", async (t) => {
  const cell = (content, attributes = "") => `<table:table-cell ${attributes}>${content}</table:table-cell>`;
  const body = `<table:table><table:table-header-rows><table:table-row>${cell(p("a") + p("b"))}${cell(p("c"))}</table:table-row></table:table-header-rows>
    <table:table-row table:number-rows-repeated="2">${cell("", 'table:number-columns-repeated="2"')}</table:table-row>
    <table:table-row table:number-rows-repeated="1000000000">${cell(p("x"))}<table:covered-table-cell/></table:table-row></table:table>`;
  assert.deepEqual(await contentOf(t, makeText(body)), [
    "| a<br>b | c |",
    "|  |  |",
    "|  |  |",
    "| x |  | (1000000000 times)",
  ]);
});

test("says which cells of a table are merged", async (t) => {
  const cell = (text, spanned = "") => `<table:table-cell ${spanned}>${p(text)}</table:table-cell>`;
  const covered = (count, text = "") =>
    `<table:covered-table-cell table:number-columns-repeated="${count}">${text}</table:covered-table-cell>`;
  const rowsOf = (...rows) =>
    contentOf(
      t,
      makeText(`<table:table>${rows.map((row) => `<table:table-row>${row}</table:table-row>`).join("")}</table:table>`),
    );

  const wide = 'table:number-columns-spanned="2"';
  const tall = 'table:number-rows-spanned="2"';
  assert.deepEqual(
    await rowsOf(
      cell("a", tall) + cell("b") + cell("c"),
      covered(1) + cell("d") + cell("e"),
      cell("Total", wide) + covered(1) + cell("f"),
    ),
    ["| a | b | c |", "| [merged above] | d | e |", "| [2 columns] Total | f |"],
  );
  assert.deepEqual(
    await rowsOf(
      cell("a", `${wide} ${tall}`) + covered(1) + cell("b"),
      covered(2) + cell("c"),
      cell("d") + cell("e") + cell("f"),
    ),
    ["| [2 columns] a | b |", "| [2 columns][merged above] | c |", "| d | e | f |"],
  );
  // Text that a program left under another cell.
  assert.deepEqual(await rowsOf(cell("a", wide) + covered(1, p("left"))), ["| a | left |"]);
});

test("marks tracked changes, also over several paragraphs", async (t) => {
  const region = (id, change) => `<text:changed-region xml:id="${id}" text:id="${id}">${change}</text:changed-region>`;
  const info = "<office:change-info><dc:creator>Ann</dc:creator><dc:date>2024</dc:date></office:change-info>";
  const body = `<text:tracked-changes>
      ${region("in", `<text:insertion>${info}</text:insertion>`)}
      ${region("out", `<text:deletion>${info}${p("30")}</text:deletion>`)}
      ${region("two", `<text:deletion>${info}${p("x")}${p('y<text:change text:change-id="two"/>')}</text:deletion>`)}
      ${region("mark", `<text:deletion>${info}${p("")}${p("")}</text:deletion>`)}
      ${region("bold", `<text:format-change>${info}</text:format-change>`)}
    </text:tracked-changes>
    ${p('in <text:change text:change-id="out"/><text:change-start text:change-id="in"/>14')}
    ${p('or<text:change-end text:change-id="in"/> <text:change-start text:change-id="bold"/>days<text:change-end text:change-id="bold"/>')}
    ${p('a<text:change text:change-id="two"/>b<text:change text:change-id="none"/>')}
    ${p('c<text:change text:change-id="mark"/>d')}`;
  assert.deepEqual(await contentOf(t, makeText(body)), [
    "in [-30-]{+14¶+}",
    "{+or+} days",
    "a[-x¶-]",
    "[-y-]b",
    "c[-¶-]",
    "d",
  ]);
});

test("shows a new paragraph mark, but not the ones inside something that is all new", async (t) => {
  const changes = `<text:tracked-changes><text:changed-region xml:id="1"><text:insertion/></text:changed-region></text:tracked-changes>`;
  const start = '<text:change-start text:change-id="1"/>';
  const end = '<text:change-end text:change-id="1"/>';
  const linesOf = (body) => contentOf(t, makeText(changes + body));
  assert.deepEqual(await linesOf(p(`One${start}`) + p(`${end}two`)), ["One{+¶+}", "two"]);
  assert.deepEqual(await linesOf(p(`One${start}`) + p("") + p(`New.${end}`)), ["One{+¶+}", "{+¶+}", "{+New.+}"]);

  const note = `<text:note text:note-class="footnote"><text:note-body>${p("A")}${p("B")}</text:note-body></text:note>`;
  assert.deepEqual(await linesOf(p(`One${start}${note}${end}`)), ["One{+[footnote: {+A+}<br>{+B+}]+}"]);
  const table = `<table:table><table:table-row><table:table-cell>${p("A")}${p("B")}</table:table-cell></table:table-row></table:table>`;
  assert.deepEqual(await linesOf(p(`One${start}`) + table + p(end)), ["One{+¶+}", "| {+A+}<br>{+B+} |", ""]);
});

test("shows links, notes, comments, images and text boxes", async (t) => {
  const note = `<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body>${p("A")}${p("B")}</text:note-body></text:note>`;
  const comment = `<office:annotation><dc:creator>Ann</dc:creator><dc:date>2024</dc:date>${p("Why?")}</office:annotation>`;
  const image =
    '<draw:frame><draw:image xlink:href="./Pictures/1.png"/><draw:image xlink:href="Pictures/old.png"/></draw:frame>';
  const box = `<draw:frame><draw:text-box>${p(" Box")}</draw:text-box></draw:frame><draw:rect>${p("")}</draw:rect>`;
  const body = p(
    `<text:a xlink:href="https://example.com/">site</text:a> <text:a xlink:href="#1">top</text:a>${note}${comment} ${image}${box} end`,
  );
  assert.deepEqual(await contentOf(t, makeText(body)), [
    "[site](https://example.com/) top[footnote: A<br>B][comment Ann: Why?] [Pictures/1.png] end",
    "Box",
  ]);
});

test("shows a picture by what it has inside, and not by the name that the program gives it", async (t) => {
  const linesOf = async (name, content) => {
    const picture = `<draw:frame><draw:image xlink:href="Pictures/${name}"/></draw:frame>`;
    const { text } = await convertBytes(t, makeText(p(picture), { [`Pictures/${name}`]: content }));
    return text.split("\n").filter((line) => line.includes("image") || line.includes("Pictures"));
  };
  const first = await linesOf("10000201000001F4000001F4AAAAAAAA.png", "a map");
  assert.equal(first.length, 1);
  assert.match(first[0], /^\[image\.png [\da-f]{8}\]$/);
  assert.deepEqual(await linesOf("10000000000001F4000001F4BBBBBBBBBBBBBBBB.png", "a map"), first);
  assert.notDeepEqual(await linesOf("10000201000001F4000001F4AAAAAAAA.png", "another map"), first);
});

test("shows headers and footers of each kind of page", async (t) => {
  const page = `<style:header>${p("Draft")}</style:header><style:header-left style:display="false">${p("no")}</style:header-left>
    <style:footer>${p("")}</style:footer><style:footer-first>${p("Page")}</style:footer-first>`;
  const styles = `<office:document-styles ${NAMESPACES}><office:master-styles><style:master-page style:name="Standard">${page}</style:master-page>
    </office:master-styles></office:document-styles>`;
  assert.deepEqual(await contentOf(t, makeText(p("Text"), { "styles.xml": styles })), [
    "Text",
    "",
    "== Header (Standard)",
    "Draft",
    "",
    "== Footer (Standard, first)",
    "Page",
  ]);
});

test("stops with tables that repeat themselves without end", async (t) => {
  let content = p("x");
  for (let level = 0; level < 9; level++) {
    content = `<table:table><table:table-row><table:table-cell table:number-columns-repeated="1000">${content}</table:table-cell></table:table-row></table:table>`;
  }
  const { problem } = await convertBytes(t, makeText(content));
  assert.ok(problem);
});

test("shows the properties, but not the ones that change on every save", async (t) => {
  const meta = `<office:document-meta ${NAMESPACES} xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0"><office:meta>
    <dc:date>2024-01-31</dc:date><dc:creator>Bob</dc:creator><meta:keyword>law</meta:keyword><meta:keyword>terms</meta:keyword>
    <meta:initial-creator>Ann</meta:initial-creator><dc:title>Terms</dc:title><meta:editing-cycles>7</meta:editing-cycles>
    <meta:user-defined meta:name="Client">Acme</meta:user-defined><meta:user-defined meta:name="Empty"/></office:meta></office:document-meta>`;
  assert.deepEqual(await contentOf(t, makeText(p("Text"), { "meta.xml": meta })), [
    "Text",
    "",
    "== Properties",
    "Title: Terms",
    "Author: Ann",
    "Keyword: law",
    "Keyword: terms",
    "Client (custom): Acme",
  ]);
});

const FO = 'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
const RSID = 'xmlns:officeooo="http://openoffice.org/2009/office"';
const style = (name, family, properties, attributes = "") =>
  `<style:style style:name="${name}" style:family="${family}" ${attributes}>${properties}</style:style>`;
const ofText = (attributes) => `<style:text-properties ${attributes}/>`;
const ofParagraph = (attributes, content = "") =>
  `<style:paragraph-properties ${attributes}>${content}</style:paragraph-properties>`;

function withStyles(body, automatic, { named = "", layout = "", pages = "", inStyles = "" } = {}) {
  return makeZip({
    mimetype: "application/vnd.oasis.opendocument.text",
    "content.xml": `<office:document-content ${NAMESPACES} ${FO} ${RSID}><office:automatic-styles>${automatic}</office:automatic-styles>
      <office:body><office:text>${body}</office:text></office:body></office:document-content>`,
    "styles.xml": `<office:document-styles ${NAMESPACES} ${FO}><office:styles>${named}</office:styles>
      <office:automatic-styles>${inStyles}${layout}</office:automatic-styles><office:master-styles>${pages}</office:master-styles></office:document-styles>`,
  });
}

const formatsOf = async (t, file) => {
  const lines = await contentOf(t, file);
  return lines.includes("== Formats") ? lines.slice(lines.indexOf("== Formats") + 1) : [];
};

test("shows the formats that are not in a style with a name", async (t) => {
  const named =
    style("Standard", "paragraph", ofText('fo:font-size="12pt"')) +
    style(
      "Text_20_body",
      "paragraph",
      ofParagraph('fo:text-align="justify"') + ofText('fo:font-size="110%"'),
      'style:parent-style-name="Standard"',
    ) +
    style("Strong_20_Emphasis", "text", ofText('fo:font-weight="bold"'), 'style:display-name="Strong Emphasis"');
  const automatic =
    style(
      "P1",
      "paragraph",
      ofParagraph('fo:text-align="center" fo:margin-left="0.5in"') + ofText('fo:font-size="16pt"'),
      'style:parent-style-name="Standard"',
    ) +
    style(
      "P2",
      "paragraph",
      ofText('fo:font-size="13.2pt" fo:background-color="transparent"'),
      'style:parent-style-name="Text_20_body"',
    ) +
    style("T1", "text", ofText('fo:font-weight="bold" fo:color="#ff0000"')) +
    style("Table1.A1", "table-cell", '<style:table-cell-properties fo:background-color="#d9d9d9"/>');
  const span = (name, text) => `<text:span text:style-name="${name}">${text}</text:span>`;
  const body = `<text:p text:style-name="P1">Terms</text:p>
    <text:p text:style-name="P2">Pay in ${span("T1", "14 ")}${span("T1", "days")}, ${span("Strong_20_Emphasis", "or")} less</text:p>
    <table:table><table:table-row><table:table-cell table:style-name="Table1.A1">${p("Price")}</table:table-cell></table:table-row></table:table>`;
  assert.deepEqual(await formatsOf(t, withStyles(body, automatic, { named })), [
    '"Terms": align center, indent left 1.27 cm, 16 pt',
    '"Pay in 14 days, or less": style Text body',
    '"14 days" in "Pay in 14 days, or less": bold, color FF0000',
    '"or" in "Pay in 14 days, or less": style Strong Emphasis',
    '"Price": cell fill D9D9D9',
  ]);
});

test("does not show what LibreOffice writes on its own", async (t) => {
  const automatic =
    style(
      "P1",
      "paragraph",
      ofParagraph('style:page-number="auto"') +
        ofText('officeooo:paragraph-rsid="001" fo:language="en" fo:country="IE"'),
    ) +
    style("T1", "text", ofText('officeooo:rsid="002"')) +
    style("T2", "text", ofText('fo:font-weight="bold" style:font-weight-asian="bold" style:font-size-complex="99pt"'));
  const span = (name, text) => `<text:span text:style-name="${name}">${text}</text:span>`;
  const body = `<text:p text:style-name="P1">One ${span("T1", "tw")}o${span("T2", ", ")}three</text:p>`;
  assert.deepEqual(await formatsOf(t, withStyles(body, automatic)), []);
});

test("uses the formats of each script", async (t) => {
  const automatic = style(
    "T1",
    "text",
    ofText('fo:font-weight="bold" fo:font-size="12pt" style:font-size-asian="20pt" style:font-weight-complex="bold"'),
  );
  const body = p(`<text:span text:style-name="T1">word 漢字 שלום</text:span>`);
  assert.deepEqual(await formatsOf(t, withStyles(body, automatic)), [
    '"word", "שלום" in "word 漢字 שלום": bold',
    '"漢字" in "word 漢字 שלום": 20 pt',
  ]);
});

test("shows the size and margins of the pages that the text uses, with their headers", async (t) => {
  const layout = (name, attributes) =>
    `<style:page-layout style:name="${name}"><style:page-layout-properties fo:margin="2cm" ${attributes}/></style:page-layout>`;
  const styles = {
    layout:
      layout("pm1", 'fo:page-width="21.001cm" fo:page-height="29.7cm"') +
      layout("pm2", 'fo:page-width="11.69in" fo:page-height="8.27in" fo:margin-left="3cm"'),
    pages: `<style:master-page style:name="Standard" style:page-layout-name="pm1"><style:header><text:p text:style-name="P1">Acme</text:p></style:header></style:master-page>
      <style:master-page style:name="Wide_20_page" style:page-layout-name="pm2"/><style:master-page style:name="Envelope" style:page-layout-name="pm2"/>`,
    inStyles: style("P1", "paragraph", ofText('fo:font-style="italic"')),
  };
  const automatic =
    style("P1", "paragraph", ofText('fo:font-weight="bold"')) +
    style("P2", "paragraph", "", 'style:master-page-name="Wide_20_page"');
  const body = `<text:p text:style-name="P1">Text</text:p><text:p text:style-name="P2">Table</text:p>`;
  assert.deepEqual(await formatsOf(t, withStyles(body, automatic, styles)), [
    "Page (Standard): A4, margins 2 cm",
    "Page (Wide page): A4 landscape, margins top 2 cm, bottom 2 cm, left 3 cm, right 2 cm",
    '"Text": bold',
    '"Acme": italic',
  ]);
});

test("shows what somebody chose in the check boxes and lists of forms", async (t) => {
  const field = (type, values) => {
    const params = values.map(([name, value]) => `<field:param field:name="${name}" field:value="${value}"/>`);
    const mark = `<field:fieldmark field:type="vnd.oasis.opendocument.field.${type}">${params.join("")}</field:fieldmark>`;
    return p(`Paid: ${mark}`);
  };
  const list = [
    ["Dropdown_ListEntry", "By card"],
    ["Dropdown_ListEntry", "In cash"],
  ];
  const body = [
    field("FORMCHECKBOX", [["Checkbox_Checked", "true"]]),
    field("FORMCHECKBOX", []),
    field("FORMDROPDOWN", [...list, ["Dropdown_Selected", "1"]]),
    field("FORMDROPDOWN", list),
    field("FORMDATE", []),
  ].join("");
  assert.deepEqual(await contentOf(t, makeText(body)), [
    "Paid: ☒",
    "Paid: ☐",
    "Paid: In cash",
    "Paid: By card",
    "Paid: ",
  ]);
});

test("shows a word in the place of the numbers of pages, which change when the text moves", async (t) => {
  const reference = (text) =>
    `<text:bookmark-ref text:reference-format="page" text:ref-name="a">${text}</text:bookmark-ref>`;
  const contents = `<text:table-of-content><text:index-body>${p("Terms<text:tab/>12")}${p("Year 2026")}</text:index-body></text:table-of-content>`;
  const body = `${contents}${p(`See page ${reference("7")}, not ${reference("Error")}`)}${p("Total<text:tab/>12")}`;
  const footer = `<style:footer>${p("Page <text:page-number>3</text:page-number> of <text:page-count>9</text:page-count>")}</style:footer>`;
  const styles = `<office:document-styles ${NAMESPACES}><office:master-styles><style:master-page style:name="Standard">${footer}</style:master-page></office:master-styles></office:document-styles>`;
  assert.deepEqual(await contentOf(t, makeText(body, { "styles.xml": styles })), [
    "Terms\t[number]",
    "Year 2026",
    "See page [number], not Error",
    "Total\t12",
    "",
    "== Footer (Standard)",
    "Page [number] of [number]",
  ]);
});
