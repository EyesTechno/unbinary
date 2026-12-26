import assert from "node:assert/strict";
import { test } from "node:test";
import { readXml, readXmlTree } from "../src/xml.js";

const read = (xml, prefixes) => [...readXml(Buffer.from(xml), prefixes)];

test("reads elements, attributes, text and CDATA", () => {
  const xml = `<?xml version="1.0"?><!-- <no/> --><a x="1 &lt; 2" y='"'>t&#233;&#x1F600;&amp;<b/><![CDATA[<&amp;]]></a>\r\n`;
  assert.deepEqual(
    read(xml).map((event) => ({ ...event, ...(event.attributes && { attributes: { ...event.attributes } }) })),
    [
      { open: "a", attributes: { x: "1 < 2", y: '"' } },
      { text: "té😀&" },
      { open: "b", attributes: {} },
      { close: "b" },
      { text: "<&amp;" },
      { close: "a" },
    ],
  );
});

test("names elements by their namespace, not by the prefix of the file", () => {
  const xml =
    '<a xmlns="urn:one" xmlns:k="urn:two" k:x="1"><k:b xmlns:k="urn:one"/><k:c y="2"/><b xmlns="urn:new"/><z:d/></a>';
  const events = read(xml, { "urn:one": "p", "urn:two": "q" }).filter(({ open }) => open);
  assert.deepEqual(
    events.map(({ open, attributes }) => [open, ...Object.keys(attributes)]),
    [["p:a", "q:x"], ["p:b"], ["q:c", "y"], ["?:b"], ["?:d"]],
  );
});

test("reads UTF-16 and other encodings", () => {
  assert.equal(readXmlTree(Buffer.from("\ufeff<a>ñ</a>", "utf16le")).children[0], "ñ");
  assert.equal(
    readXmlTree(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><a>ñ</a>', "latin1")).children[0],
    "ñ",
  );
  const quotes = Buffer.from('<?xml version="1.0" encoding="windows-1252"?><a>\x93\x80\x94</a>', "latin1");
  assert.equal(readXmlTree(quotes).children[0], "“€”");
});

test("does not accept a DOCTYPE or unknown entities", () => {
  assert.throws(() => read('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>'), /DOCTYPE/);
  assert.throws(() => read("<a>&x;</a>"), /unknown entity/);
  assert.throws(() => read("<a>&constructor;</a>"), /unknown entity/);
});

test("skips a DOCTYPE if there is a list of names of characters, without reading it", () => {
  const readPage = (xml) => readXmlTree(Buffer.from(xml), {}, { nbsp: "\u00a0" }).children[0];
  const doctype = '<!DOCTYPE html PUBLIC "-//W3C//DTD >" "http://x/x.dtd"';
  assert.equal(readPage(`${doctype}><a>1&nbsp;&lt;</a>`), "1\u00a0<");
  assert.equal(readPage(`${doctype} [<!ENTITY nbsp "no"> <!-- [] -->]><a>&nbsp;</a>`), "\u00a0");
  assert.throws(() => readPage('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>'), /unknown entity/);
  assert.throws(() => readPage("<a><!DOCTYPE a></a>"), /DOCTYPE/);
  for (const start of ["<!DOCTYPE ", "<!DOCTYPE [", '<!DOCTYPE "', "<!DOCTYPE []"]) {
    assert.throws(() => readPage(start + " a".repeat(5_000_000)), /damaged/);
  }
});

test("rejects damaged XML", () => {
  for (const xml of ["<a>", "<a></b>", "</a>", "<a b></a>", '<a b="1', "<a", "< a/>", "<!-- ", "<a>&#x110000;</a>"]) {
    assert.throws(() => read(xml), /damaged/, xml);
  }
  assert.throws(() => readXmlTree(Buffer.from("")), /damaged/);
  assert.throws(() => readXmlTree(Buffer.from("<a/><b>")), /damaged/);
  assert.throws(() => read("<a>".repeat(1000)), /nested too deeply/);
});

test("takes a time that grows with the size, not more", () => {
  const started = performance.now();
  for (const piece of ["a", " ", "a=", "<", "&", '"'])
    assert.throws(() => read(`<a ${piece.repeat(500_000)}`), /damaged/);
  assert.ok(performance.now() - started < 5000);
});
