import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeZip } from "../helpers.js";

const NAMESPACES = ["office", "text", "table", "style", "presentation"]
  .map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`)
  .concat(
    'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"',
    'xmlns:xlink="http://www.w3.org/1999/xlink"',
  )
  .concat('xmlns:dc="http://purl.org/dc/elements/1.1/"', 'xmlns:officeooo="http://openoffice.org/2009/office"')
  .join(" ");
const make = (kind, body, styles = "") =>
  makeZip({
    mimetype: `application/vnd.oasis.opendocument.${kind === "drawing" ? "graphics" : kind}`,
    "content.xml": `<office:document-content ${NAMESPACES}><office:automatic-styles>${styles}</office:automatic-styles>
      <office:body><office:${kind}>${body}</office:${kind}></office:body></office:document-content>`,
  });

const p = (text) => `<text:p>${text}</text:p>`;
const box = (content, attributes = "") =>
  `<draw:frame ${attributes}><draw:text-box>${content}</draw:text-box></draw:frame>`;
const title = (text) => box(p(text), 'presentation:class="title"');
const pageStyle = (name, attributes) =>
  `<style:style style:name="${name}"><style:drawing-page-properties ${attributes}/></style:style>`;

test("shows each slide with its title, text, tables and images", async (t) => {
  const table = `<draw:frame><table:table><table:table-row><table:table-cell>${p("a")}</table:table-cell><table:table-cell>${p("b")}</table:table-cell>
    </table:table-row></table:table><draw:image xlink:href="Pictures/preview.svm"/></draw:frame>`;
  const list = `<text:list><text:list-item>${p("one")}<text:list><text:list-item>${p("two")}</text:list-item></text:list></text:list-item></text:list>`;
  const body = `<draw:page draw:name="page1">${box(list)}${title("Sales<text:line-break/>of 2024")}</draw:page>
    <draw:page draw:name="page2"><draw:g><draw:custom-shape>${p("in a group")}</draw:custom-shape><draw:line>${p("")}</draw:line></draw:g>${table}
      <draw:frame><draw:image xlink:href="Pictures/1.png">${p("")}</draw:image></draw:frame></draw:page>`;
  assert.deepEqual(await contentOf(t, make("presentation", body)), [
    "== Slide: Sales<br>of 2024",
    "- one",
    "  - two",
    "",
    "== Slide",
    "in a group",
    "| a | b |",
    "[Pictures/1.png]",
  ]);
});

test("shows hidden slides, footers, notes and comments", async (t) => {
  const styles =
    pageStyle("dp1", 'presentation:visibility="hidden" presentation:display-footer="true"') +
    pageStyle("dp2", 'presentation:display-footer="false"');
  const comment = (kind) =>
    `<${kind}:annotation><dc:creator>Ann</dc:creator><dc:date>2024</dc:date>${p("Why?")}${p("How?")}</${kind}:annotation>`;
  const notes = `<presentation:notes><draw:page-thumbnail/>${box(p("Be quick"), 'presentation:class="notes"')}</presentation:notes>`;
  const empty = `<presentation:notes>${box("", 'presentation:class="notes" presentation:placeholder="true"')}</presentation:notes>`;
  const body = `<presentation:footer-decl presentation:name="ftr1">Acme</presentation:footer-decl>
    <draw:page draw:style-name="dp1" presentation:use-footer-name="ftr1">${notes}${comment("office")}</draw:page>
    <draw:page draw:style-name="dp2" presentation:use-footer-name="ftr1">${title("Next")}${empty}${comment("officeooo")}</draw:page>`;
  assert.deepEqual(await contentOf(t, make("presentation", body, styles)), [
    "== Slide (hidden)",
    "[footer] Acme",
    "[notes] Be quick",
    "[comment] Ann: Why?",
    "How?",
    "",
    "== Slide: Next",
    "[comment] Ann: Why?",
    "How?",
  ]);
});

test("does not show what changes on its own", async (t) => {
  const number = "<text:page-number>3</text:page-number>";
  const date = '<text:date text:date-value="2024-01-31">31/01/24</text:date>';
  const body = `<draw:page>${box(p(number))}${box(p(`${number} of 9, ${date}, <text:date text:fixed="true">1 May</text:date>`))}</draw:page>`;
  assert.deepEqual(await contentOf(t, make("presentation", body)), ["== Slide", "[slide number] of 9, [date], 1 May"]);
});

test("shows the pages of a drawing, with their name if they have one", async (t) => {
  const body = `<draw:page draw:name="page1"><draw:rect>${p("Client")}</draw:rect></draw:page>
    <draw:page draw:name="Network"><draw:connector>${p("HTTP")}</draw:connector></draw:page>`;
  assert.deepEqual(await contentOf(t, make("drawing", body)), ["== Page", "Client", "", "== Page: Network", "HTTP"]);
});

test("says when it is damaged", async (t) => {
  const file = makeZip({
    "content.xml": `<office:document-content ${NAMESPACES}><office:body><office:presentation><draw:page>`,
  });
  assert.equal((await convertBytes(t, file)).problem, "its XML is damaged");
  const groups = make("drawing", `<draw:page>${"<draw:g>".repeat(600)}${"</draw:g>".repeat(600)}</draw:page>`);
  assert.equal((await convertBytes(t, groups)).problem, "its XML is nested too deeply");
});

test("shows the formats of each slide that are not in a style with a name", async (t) => {
  const FO = 'xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';
  const style = (name, family, properties, parent = "") =>
    `<style:style style:name="${name}" style:family="${family}" ${parent && `style:parent-style-name="${parent}"`}>${properties}</style:style>`;
  const text = (attributes) => `<style:text-properties ${attributes}/>`;
  const shape = (attributes) => `<style:graphic-properties ${attributes}/>`;
  const automatic =
    style("dp1", "drawing-page", '<style:drawing-page-properties draw:fill="solid" draw:fill-color="#000080"/>') +
    style("pr1", "presentation", shape('draw:fill-color="#ffffff"'), "Default-outline1") +
    style("gr1", "graphic", shape('draw:fill="solid" draw:fill-color="#00aa00"')) +
    style("T1", "text", text('fo:font-size="20pt"')) +
    style("T2", "text", text('fo:font-size="28pt" fo:font-weight="bold"'));
  const span = (name, content) => p(`<text:span text:style-name="${name}">${content}</text:span>`);
  const list = `<text:list><text:list-item>${span("T2", "One")}<text:list><text:list-item>${span("T1", "Two")}</text:list-item></text:list></text:list-item></text:list>`;
  const body = `<draw:page draw:style-name="dp1" draw:master-page-name="Default">${title("Plan")}
    ${box(list, 'presentation:style-name="pr1" presentation:class="outline"')}<draw:rect draw:style-name="gr1">${p("Box")}</draw:rect></draw:page>`;
  const file = makeZip({
    mimetype: "application/vnd.oasis.opendocument.presentation",
    "content.xml": `<office:document-content ${NAMESPACES} ${FO}><office:automatic-styles>${automatic}</office:automatic-styles>
      <office:body><office:presentation>${body}</office:presentation></office:body></office:document-content>`,
    "styles.xml": `<office:document-styles ${NAMESPACES} ${FO}><office:styles>${style("Default-outline1", "presentation", text('fo:font-size="28pt"'))}
      ${style("Default-outline2", "presentation", text('fo:font-size="20pt"'), "Default-outline1")}</office:styles><office:automatic-styles>
      <style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout></office:automatic-styles>
      <office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1"/></office:master-styles></office:document-styles>`,
  });
  assert.deepEqual(await contentOf(t, file), [
    "== Slide: Plan",
    "- One",
    "  - Two",
    "Box",
    "",
    "== Formats",
    "Size of the slides: 28 × 15.75 cm",
    "",
    "== Formats of the slide: Plan",
    "Background: fill 000080",
    '"One": bold',
    '"Box": shape fill 00AA00',
  ]);
});
