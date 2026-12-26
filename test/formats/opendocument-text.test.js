import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, convertBytes, makeZip } from "../helpers.js";

const NAMESPACES = ["office", "text", "table", "style"]
  .map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name}:1.0"`)
  .concat('xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"', 'xmlns:xlink="http://www.w3.org/1999/xlink"')
  .concat('xmlns:dc="http://purl.org/dc/elements/1.1/"')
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

test("shows lists inside others, and headings in lists", async (t) => {
  const item = (content) => `<text:list-item>${content}</text:list-item>`;
  const inner = `<text:list>${item(p("b"))}</text:list>`;
  const body = `<text:list><text:list-header>${p("Intro")}</text:list-header>${item(p("a") + p("more") + inner)}
    ${item(`<text:list>${item('<text:h text:outline-level="1">Title</text:h>')}</text:list>`)}</text:list>`;
  assert.deepEqual(await contentOf(t, makeText(body)), ["  Intro", "- a", "  more", "  - b", "# Title"]);
});

test("shows a table row in one line, with the repeated ones", async (t) => {
  const cell = (content, attributes = "") => `<table:table-cell ${attributes}>${content}</table:table-cell>`;
  const body = `<table:table><table:table-header-rows><table:table-row>${cell(p("a") + p("b"))}${cell(p("c"))}</table:table-row></table:table-header-rows>
    <table:table-row table:number-rows-repeated="2">${cell("", 'table:number-columns-repeated="2"')}</table:table-row>
    <table:table-row table:number-rows-repeated="1000000000">${cell(p("x"))}<table:covered-table-cell/></table:table-row></table:table>`;
  assert.deepEqual(await contentOf(t, makeText(body)), ["| a<br>b | c |", "|  |  |", "|  |  |", "| x |  | (1000000000 times)"]);
});

test("marks tracked changes, also over several paragraphs", async (t) => {
  const region = (id, change) => `<text:changed-region xml:id="${id}" text:id="${id}">${change}</text:changed-region>`;
  const info = "<office:change-info><dc:creator>Ann</dc:creator><dc:date>2024</dc:date></office:change-info>";
  const body = `<text:tracked-changes>
      ${region("in", `<text:insertion>${info}</text:insertion>`)}
      ${region("out", `<text:deletion>${info}${p("30")}</text:deletion>`)}
      ${region("two", `<text:deletion>${info}${p("x")}${p('y<text:change text:change-id="two"/>')}</text:deletion>`)}
      ${region("bold", `<text:format-change>${info}</text:format-change>`)}
    </text:tracked-changes>
    ${p('in <text:change text:change-id="out"/><text:change-start text:change-id="in"/>14')}
    ${p('or<text:change-end text:change-id="in"/> <text:change-start text:change-id="bold"/>days<text:change-end text:change-id="bold"/>')}
    ${p('a<text:change text:change-id="two"/>b<text:change text:change-id="none"/>')}`;
  assert.deepEqual(await contentOf(t, makeText(body)), ["in [-30-]{+14+}", "{+or+} days", "a[-x-]", "[-y-]b"]);
});

test("shows links, notes, comments, images and text boxes", async (t) => {
  const note = `<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body>${p("A")}${p("B")}</text:note-body></text:note>`;
  const comment = `<office:annotation><dc:creator>Ann</dc:creator><dc:date>2024</dc:date>${p("Why?")}</office:annotation>`;
  const image = '<draw:frame><draw:image xlink:href="./Pictures/1.png"/><draw:image xlink:href="Pictures/old.png"/></draw:frame>';
  const box = `<draw:frame><draw:text-box>${p(" Box")}</draw:text-box></draw:frame><draw:rect>${p("")}</draw:rect>`;
  const body = p(`<text:a xlink:href="https://example.com/">site</text:a> <text:a xlink:href="#1">top</text:a>${note}${comment} ${image}${box} end`);
  assert.deepEqual(await contentOf(t, makeText(body)), [
    "[site](https://example.com/) top[footnote: A<br>B][comment Ann: Why?] [Pictures/1.png] end",
    "Box",
  ]);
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
