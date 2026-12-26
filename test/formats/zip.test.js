import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { convertBytes, makeWord, makeZip, wordParts } from "../helpers.js";

const line = (name, content) =>
  `${name} ${Buffer.byteLength(content)} bytes ${createHash("sha256").update(content).digest("hex").slice(0, 16)}`;

async function partsOf(t, bytes) {
  const { text, problem } = await convertBytes(t, bytes);
  assert.equal(problem, undefined);
  return text.slice(0, text.indexOf("\n\n== File")).split("\n");
}

test("lists the files by name, whatever their order in the ZIP", async (t) => {
  const files = { "b.txt": "two", "META-INF/MANIFEST.MF": "Manifest-Version: 1.0\n", "dir/": "", "../ñ\n": "" };
  const expected = [
    "== Parts",
    line("../ñ\\n", ""),
    line("META-INF/MANIFEST.MF", files["META-INF/MANIFEST.MF"]),
    line("b.txt", "two"),
  ];
  assert.deepEqual(await partsOf(t, makeZip(files)), expected);
  assert.deepEqual(await partsOf(t, makeZip(Object.entries(files).reverse())), expected);
});

test("reads one without files", async (t) => {
  assert.deepEqual(await partsOf(t, makeZip({})), ["== Parts"]);
});

test("leaves the documents to their own formats", async (t) => {
  assert.match(
    (await convertBytes(t, makeWord("<w:p><w:r><w:t>Hello</w:t></w:r></w:p>"))).text,
    /^Hello\n\n== Parts\n/,
  );
  const damaged = makeZip({ ...wordParts(""), "word/document.xml": "<w:document" });
  assert.equal((await convertBytes(t, damaged)).problem, "its XML is damaged");
});

test("says why one cannot be read", async (t) => {
  const encrypted = makeZip({ a: "a" }, (_, entry) => Object.assign(entry, { flags: 1 }));
  assert.equal((await convertBytes(t, encrypted)).problem, "it is encrypted");
  const wrong = makeZip({ a: "a" }, (_, entry) => Object.assign(entry, { crc: 1 }));
  assert.equal((await convertBytes(t, wrong)).problem, "a is damaged");
  const large = makeZip({ a: Buffer.alloc(5000), b: Buffer.alloc(5000) });
  assert.match((await convertBytes(t, large, { unpackedBytes: 9000 })).problem, /too large once unpacked/);
});
