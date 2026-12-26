import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { contentOf, convertBytes } from "../helpers.js";

const short = (content) => `${content.length} bytes ${createHash("sha256").update(content).digest("hex").slice(0, 16)}`;

// One file of a tar: its header and its content, both in blocks of 512 bytes.
function entry(
  name,
  content = "",
  { type = "0", mode = "0000644", link = "", prefix = "", size, change = () => {} } = {},
) {
  const header = Buffer.alloc(512);
  header.write(name, 0);
  header.write(mode, 100);
  header.write(size ?? Buffer.byteLength(content).toString(8).padStart(11, "0"), 124, "latin1");
  header.write(type, 156);
  header.write(link, 157);
  header.write("ustar\x0000", 257);
  header.write(prefix, 345);
  change(header);
  header.fill(" ", 148, 156);
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(`${sum.toString(8).padStart(6, "0")}\0`, 148);
  const data = Buffer.alloc(Math.ceil(Buffer.byteLength(content) / 512) * 512);
  data.write(content);
  return Buffer.concat([header, data]);
}
const END = Buffer.alloc(1024);
const tar = (...entries) => Buffer.concat([...entries, END]);
const record = (text) => {
  const length = Buffer.byteLength(text) + 4;
  return `${String(length).padStart(2, "0")} ${text}\n`;
};

test("lists the files by name, with permissions and links", async (t) => {
  const entries = [
    entry("b.txt", "two"),
    entry("run", "x", { mode: "0000755" }),
    entry("folder/", "", { type: "5", mode: "0000755" }),
    entry("a", "", { type: "2", link: "../b.txt", mode: "0000777" }),
    entry("c", "", { type: "1", link: "b.txt" }),
    entry("d", "", { type: "6" }),
    entry("name", "z", { prefix: "a/long/folder" }),
  ];
  const expected = [
    "== Files",
    "a 777 link to ../b.txt",
    `a/long/folder/name 644 ${short("z")}`,
    `b.txt 644 ${short("two")}`,
    "c 644 same file as b.txt",
    "d 644 pipe",
    "folder 755 folder",
    `run 755 ${short("x")}`,
  ];
  assert.deepEqual(await contentOf(t, tar(...entries)), expected);
  assert.deepEqual(await contentOf(t, gzipSync(tar(...entries.reverse()))), expected);
});

test("reads long names and other extensions", async (t) => {
  const long = `${"folder/".repeat(20)}ñ`;
  const binary = `\x80${"\0".repeat(10)}\x03`;
  const file = tar(
    entry("pax_global_header", record("comment=1234"), { type: "g" }),
    entry("header", record("path=ñ/1") + record("linkpath=x") + record("mtime=1.5"), { type: "x" }),
    entry("short", "one"),
    entry("././@LongLink", `${long}\0`, { type: "L" }),
    entry("short", "two"),
    entry("again", "new", { size: binary }),
    entry("again", "old"),
    entry("holes", "abc", { type: "S" }),
  );
  assert.deepEqual(await contentOf(t, file), [
    "== Files",
    "Comment: 1234",
    `again 644 ${short("new")}`,
    `again 644 ${short("old")}`,
    `${long} 644 ${short("two")}`,
    `holes 644 ${short("abc")} without its holes`,
    `ñ/1 644 ${short("one")}`,
  ]);
});

test("shows text in gzip as it is, and other content as a checksum", async (t) => {
  assert.deepEqual(await contentOf(t, gzipSync("a\r\n\nñ\x1b\n")), ["a", "", "ñ\\u{1b}"]);
  assert.deepEqual(await contentOf(t, gzipSync(Buffer.from([1, 0, 255]))), [
    `Content: ${short(Buffer.from([1, 0, 255]))}`,
  ]);
  assert.deepEqual(await contentOf(t, Buffer.concat([gzipSync("one\n"), gzipSync("two\n")])), ["one", "two"]);
});

test("says when one is damaged or too large", async (t) => {
  const file = tar(entry("a", "text"));
  const second = tar(entry("a"), Buffer.alloc(512, 1));
  const damaged = [
    file.subarray(0, 514),
    second,
    tar(entry("a", "", { size: "77777777777" })),
    tar(entry("x", "99 path=a\n", { type: "x" })),
  ];
  for (const bytes of damaged) assert.equal((await convertBytes(t, bytes)).problem, "the tar file is damaged");
  assert.equal((await convertBytes(t, gzipSync("text").subarray(0, -6))).problem, "the gzip data is damaged");
  assert.match(
    (await convertBytes(t, gzipSync(Buffer.alloc(9000)), { unpackedBytes: 5000 })).problem,
    /too large once unpacked/,
  );
  assert.match((await convertBytes(t, tar(entry("a"), entry("b")), { zipEntries: 1 })).problem, /more than 1 parts/);
});
