import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS } from "../src/limits.js";
import { Zip } from "../src/zip.js";
import { makeZip } from "./helpers.js";

test("reads parts, and finds them without regard to case or slashes", () => {
  const zip = new Zip(makeZip({ "Word\\Document.xml": "text", "/b": "", "../../escape": "x" }));
  assert.deepEqual(zip.names, ["../../escape", "/b", "Word\\Document.xml"]);
  assert.equal(zip.read("word/document.xml").toString(), "text");
  assert.equal(zip.read("b").length, 0);
  assert.throws(() => zip.read("c"), /c is missing/);
});

test("prefers the part with the exact name", () => {
  const zip = new Zip(
    makeZip([
      ["a", "one"],
      ["A", "two"],
    ]),
  );
  assert.equal(zip.read("a").toString(), "one");
  assert.equal(zip.read("A").toString(), "two");
});

test("reads the last one of two ZIP files in a row, like other programs", () => {
  const zip = new Zip(Buffer.concat([makeZip({ a: "old" }), makeZip({ a: "new", b: "" })]));
  assert.deepEqual(zip.names, ["a", "b"]);
  assert.equal(zip.read("a").toString(), "new");
});

test("reads empty parts that say they are compressed", () => {
  const zip = new Zip(makeZip({ a: "" }, (_, entry) => Object.assign(entry, { packedSize: 0 })));
  assert.equal(zip.read("a").length, 0);
});

test("rejects damaged and encrypted files", () => {
  const good = makeZip({ a: "text" });
  assert.throws(() => new Zip(good.subarray(0, -10)), /directory is missing/);
  assert.throws(() => new Zip(Buffer.concat([good.subarray(0, 10), good.subarray(-22)])), /damaged/);
  const changed = (change) => new Zip(makeZip({ a: "text" }, (_, entry) => Object.assign(entry, change)));
  assert.throws(() => changed({ crc: 1 }).read("a"), /a is damaged/);
  assert.throws(() => changed({ flags: 1 }).read("a"), /encrypted/);
  assert.throws(() => changed({ method: 99 }).read("a"), /not supported/);
});

test("stops when the content is too large, whatever size the file declares", (t) => {
  const { unpackedBytes, zipEntries } = LIMITS;
  t.after(() => Object.assign(LIMITS, { unpackedBytes, zipEntries }));
  const parts = { a: Buffer.alloc(600), b: Buffer.alloc(600) };
  const bomb = makeZip(parts, (_, entry) => Object.assign(entry, { size: 1 }));
  LIMITS.unpackedBytes = 1000;
  const zip = new Zip(bomb);
  assert.equal(zip.read("a").length, 600);
  // Reading it again does not count twice.
  assert.equal(zip.read("a").length, 600);
  assert.throws(() => zip.read("b"), /too large/);
  LIMITS.zipEntries = 1;
  assert.throws(() => new Zip(bomb), /more than 1 parts/);
});

test("does not read parts with two names or on top of others, where programs see different things", () => {
  const bytes = makeZip({ "a.txt": "text", "b.txt": "other" });
  assert.equal(String(new Zip(bytes).read("a.txt")), "text");

  const renamed = Buffer.from(bytes);
  renamed.write("c.txt", renamed.indexOf("a.txt"));
  assert.throws(() => new Zip(renamed).read("a.txt"), { message: "a.txt has another name inside the ZIP" });

  const longer = Buffer.from(bytes);
  const size = longer.lastIndexOf("a.txt") - 46 + 20;
  longer.writeUInt32LE(longer.readUInt32LE(size) + 1, size);
  assert.throws(() => new Zip(longer).read("a.txt"), { message: "a.txt overlaps with another part" });
  assert.equal(String(new Zip(longer).read("b.txt")), "other");
});
