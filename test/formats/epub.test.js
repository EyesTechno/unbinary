import assert from "node:assert/strict";
import { test } from "node:test";
import { contentOf, makeZip } from "../helpers.js";

const CONTAINER = `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>
  <rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
const page = (body) =>
  `<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>No</title></head><body>${body}</body></html>`;

// Each chapter is [name, body, attributes of its place in the order].
function makeBook(chapters, { metadata = "", items = "", parts = {} } = {}) {
  const list = chapters.map(
    ([name], index) => `<item id="c${index}" href="${encodeURI(name)}" media-type="application/xhtml+xml"/>`,
  );
  const order = chapters.map(([, , attributes = ""], index) => `<itemref idref="c${index}" ${attributes}/>`);
  const pages = chapters.filter(([, body]) => body !== undefined).map(([name, body]) => [`OPS/${name}`, page(body)]);
  return makeZip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": CONTAINER,
    "OPS/book.opf": `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <metadata>${metadata}</metadata><manifest>${items}${list.join("")}</manifest><spine>${order.join("")}</spine></package>`,
    ...Object.fromEntries(pages),
    ...parts,
  });
}

const textOf = async (t, body) => (await contentOf(t, makeBook([["a.xhtml", body]]))).slice(1);

test("shows the chapters in the order of the book", async (t) => {
  const items = '<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>';
  const parts = { "OPS/nav.xhtml": page('<nav><ol><li><a href="b.xhtml">One</a></li></ol></nav>') };
  const chapters = [
    ["b.xhtml", "<h1>One</h1>"],
    ["a ñ.xhtml", "<p>Two</p>", 'linear="no"'],
    ["gone.xhtml"],
    ["empty.xhtml", ""],
  ];
  assert.deepEqual(await contentOf(t, makeBook(chapters, { items, parts })), [
    "== Contents (OPS/nav.xhtml)",
    "- [One](b.xhtml)",
    "",
    "== Chapter (OPS/b.xhtml)",
    "# One",
    "",
    "== Chapter outside the main order (OPS/a ñ.xhtml)",
    "Two",
    "",
    "== Chapter (OPS/gone.xhtml)",
    "(its content is missing)",
    "",
    "== Chapter (OPS/empty.xhtml)",
    "(no text)",
  ]);
});

test("shows paragraphs, lists, tables and links", async (t) => {
  const body = `<h2>A<br/>B</h2>loose <b>text</b><p>One
      &mdash;&nbsp;two<a id="x"/> <a href="#n1">1</a></p><div><p>Three</p></div><script>no()</script>
    <ul><li>a<ul><li>b</li></ul></li><li><p>c</p><p>d</p></li></ul>
    <table><tr><th>x</th><td><p>y</p><p>z</p></td></tr></table><hr/>
    <a href="big.xhtml"><p>Big</p></a><dl><dt>Term</dt><dd>Means</dd></dl><ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby>`;
  assert.deepEqual(await textOf(t, body), [
    "## A<br>B",
    "loose text",
    "One —\u00a0two [1](#n1)",
    "Three",
    "- a",
    "  - b",
    "- c",
    "  d",
    "| x | y<br>z |",
    "---",
    "Big",
    "(big.xhtml)",
    "Term",
    "  Means",
    "漢(kan)",
  ]);
});

test("keeps the spaces of code, and shows images and formulas", async (t) => {
  const body = `<pre>
if (a)
  <b>b</b>()
</pre><p><img src="../img/a%20b.png" alt="A cat"/><img src="data:image/png;base64,AAAA"/></p>
    <math xmlns="http://www.w3.org/1998/Math/MathML"><mi>x</mi> <mo>=</mo> <mn>1</mn></math>
    <svg xmlns="http://www.w3.org/2000/svg" xmlns:l="http://www.w3.org/1999/xlink"><title>no</title><image l:href="c.png"/><text>In</text></svg>`;
  assert.deepEqual(await textOf(t, body), [
    "if (a)",
    "  b()",
    "[img/a b.png: A cat][data:image/png]",
    "x=1",
    "[OPS/c.png]",
    "In",
  ]);
});

test("shows the metadata, but not what changes on every save", async (t) => {
  const metadata = `<dc:title id="t">Moby Dick</dc:title><meta refines="#t" property="title-type">main</meta><dc:creator>Ann</dc:creator>
    <meta property="dcterms:modified">2024-01-31T00:00:00Z</meta><meta name="cover" content="img"/><link rel="license" href="https://example.com"/>`;
  const lines = await contentOf(t, makeBook([["a.xhtml", "<p>x</p>"]], { metadata }));
  assert.deepEqual(lines.slice(3), [
    "== Properties",
    "title: Moby Dick",
    "title, title-type: main",
    "creator: Ann",
    "cover: img",
    "link (license): https://example.com",
  ]);
});

test("still shows the other chapters if one is damaged", async (t) => {
  assert.deepEqual(
    await contentOf(
      t,
      makeBook([
        ["a.xhtml", "<p>"],
        ["b.xhtml", "&foo;"],
        ["c.xhtml", "Fine"],
      ]),
    ),
    [
      "== Chapter (OPS/a.xhtml)",
      "(not shown: its XML is damaged)",
      "",
      "== Chapter (OPS/b.xhtml)",
      "(not shown: its XML has an unknown entity)",
      "",
      "== Chapter (OPS/c.xhtml)",
      "Fine",
    ],
  );
});
