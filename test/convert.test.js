import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { convert, runWorker } from "../src/convert.js";
import { LIMITS } from "../src/limits.js";
import { convertBytes, makeOle, makeWord, makeZip, temporaryFolder, wordParts } from "./helpers.js";

const paragraph = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("ends with the checksum of the file", async (t) => {
  const file = makeWord(paragraph("a"));
  const { text } = await convertBytes(t, file);
  assert.ok(text.endsWith(`\n\n== File\n${file.length} bytes, sha256 ${sha256(file)}\n`));
  assert.equal((await convertBytes(t, file)).text, text);
});

test("leaves text as it is, such as a Git LFS pointer", async (t) => {
  for (const text of [
    "",
    "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n",
    "ñ\r\n\x1b[31m",
  ]) {
    assert.equal((await convertBytes(t, text)).text, text);
  }
});

test("shows text in the encodings of old programs, which some save as .xls or .doc", async (t) => {
  const text = "Año\t10 €\r\nJosé\t20\r\n";
  const swapped = Buffer.from(`\ufeff${text}`, "utf16le").swap16();
  for (const bytes of [
    Buffer.from(text.replace("€", "\x80"), "latin1"),
    Buffer.from(`\ufeff${text}`, "utf16le"),
    swapped,
  ]) {
    const end = `== File\n${bytes.length} bytes, sha256 ${sha256(bytes)}\n`;
    assert.equal((await convertBytes(t, bytes)).text, `Año\t10 €\nJosé\t20\n(all the lines end in CRLF)\n\n${end}`);
  }
  assert.ok((await convertBytes(t, Buffer.from("\xe9\x1b[31m\n", "latin1"))).text.startsWith("é\\u{1b}[31m\n"));
  for (const other of ["\xe9\x07\n", "\xe9"]) assert.ok((await convertBytes(t, Buffer.from(other, "latin1"))).problem);
});

test("shows control characters instead of sending them to the terminal", async (t) => {
  const { text } = await convertBytes(t, makeWord(paragraph("a&#27;[31mb\u202ec&#0;\u200fd")));
  assert.ok(text.startsWith("a\\u{1b}[31mb\\u{202e}c\\u{0}\u200fd\n"));
});

test("shows one line with the reason, the size and the checksum when it cannot read a file", async (t) => {
  const word = makeWord(paragraph("a".repeat(1000)));
  const doctype = makeZip({ ...wordParts(""), "word/document.xml": "<!DOCTYPE a><a/>" });
  const cases = [
    [Buffer.from([0, 1, 2]), "it is encrypted, damaged or in a format that unbinary does not know"],
    [makeOle({ EncryptedPackage: "a" }), "it is encrypted, damaged or in a format that unbinary does not know"],
    [word.subarray(0, -30), "the ZIP directory is missing"],
    [doctype, "its XML has a DOCTYPE, which is not read for safety"],
    [word, "it is too large", { fileBytes: 10 }],
    [word, "its content is too large once unpacked", { unpackedBytes: 500 }],
    [word, "it has too much text", { outputLength: 500 }],
  ];
  for (const [bytes, reason, limits] of cases) {
    const { text, problem } = await convertBytes(t, bytes, limits);
    assert.equal(problem, reason);
    assert.equal(
      text,
      `unbinary could not read this file: ${reason}. ${bytes.length} bytes, sha256 ${sha256(bytes)}\n`,
    );
  }
});

test("says when a file is only the note that Office leaves while a document is open", async (t) => {
  const note = (size, name) => {
    const bytes = Buffer.alloc(size);
    bytes[0] = name.length;
    bytes.write(name, 1, "latin1");
    bytes.writeUInt16LE(name.length, size / 3);
    bytes.write(name, size / 3 + 2, "utf16le");
    return bytes;
  };
  for (const size of [162, 165]) {
    const { problem } = await convertBytes(t, note(size, "Ann"));
    assert.equal(problem, "it is not a document, but the note that Office leaves while one is open");
  }
  for (const other of [note(162, ""), note(162, "\x01"), note(168, "Ann"), Buffer.alloc(162, 0xff)]) {
    assert.match((await convertBytes(t, other)).problem, /^it is encrypted, damaged or/);
  }
});

test("shows control characters in the reason too", async (t) => {
  const zip = makeZip({ "a\x1b[2J\nb": "x" }, (_, entry) => Object.assign(entry, { crc: 0 }));
  const { text } = await convertBytes(t, zip);
  assert.ok(text.startsWith("unbinary could not read this file: a\\u{1b}[2J\\nb is damaged. "), text);
});

test("stops a file that takes too much time or memory", async (t) => {
  const large = makeWord(paragraph("a").repeat(300_000));
  assert.match((await convertBytes(t, large, { seconds: 0.05 })).problem, /took more than 0.05 seconds/);
  assert.match((await convertBytes(t, large, { memoryMegabytes: 20 })).problem, /too much memory/);
});

// Its content is small in the file, but not in memory.
function makeHeavyPdf() {
  const size = 1024 * 1024;
  return `%PDF-1.7
1 0 obj <</Pages 2 0 R /Type /Catalog>> endobj
2 0 obj <</Kids [3 0 R]>> endobj
3 0 obj <</Contents [${"4 0 R ".repeat(300)}]>> endobj
4 0 obj <</Length ${size}>> stream
${" ".repeat(size)}
endstream endobj`;
}

test("stops a file that needs too much memory for bytes, which Node does not limit", async (t) => {
  assert.equal((await convertBytes(t, makeHeavyPdf(), { memoryMegabytes: 100 })).problem, "it needs too much memory");
});

test("keeps the same limits in a thread, for clients where it cannot start a process", async (t) => {
  const folder = temporaryFolder(t);
  const run = (bytes, limits = {}, signal) => {
    const path = join(folder, "file");
    writeFileSync(path, bytes);
    return runWorker({ path, folder: join(folder, "copy"), limits }, { ...LIMITS, ...limits }, signal);
  };
  const large = makeWord(paragraph("a").repeat(300_000));
  assert.match((await run(makeWord(paragraph("a")))).text, /^a\n/);
  assert.deepEqual(await run(Buffer.from([0, 1, 2])), {
    problem: "it is encrypted, damaged or in a format that unbinary does not know",
  });
  assert.deepEqual(await run(large, { fileBytes: 10 }), { problem: "it is too large" });
  assert.deepEqual(await run(large, { seconds: 0.05 }), { problem: "it took more than 0.05 seconds" });
  assert.deepEqual(await run(large, { memoryMegabytes: 20 }), { problem: "it needs too much memory" });
  assert.deepEqual(await run(makeHeavyPdf(), { memoryMegabytes: 100 }), { problem: "it needs too much memory" });
  const before = Date.now();
  assert.ok((await run(large, {}, AbortSignal.timeout(50))).problem);
  assert.ok(Date.now() - before < 1000);
});

test("deletes its temporary files", async (t) => {
  // A folder of its own, because other tests run at the same time.
  const folder = temporaryFolder(t);
  const names = ["TMPDIR", "TEMP", "TMP"];
  const before = names.map((name) => process.env[name]);
  t.after(() =>
    names.forEach((name, index) =>
      before[index] === undefined ? delete process.env[name] : (process.env[name] = before[index]),
    ),
  );
  for (const name of names) process.env[name] = folder;
  const path = join(folder, "file.db");
  const database = new DatabaseSync(path);
  database.exec("CREATE TABLE t(a)");
  database.close();
  assert.match((await convert(path)).text, /CREATE TABLE t/);
  writeFileSync(path, readFileSync(path).fill(1, 100));
  assert.match((await convert(path)).problem, /SQLite/);
  assert.deepEqual(readdirSync(folder), ["file.db"]);
});

test("fails if there is no file", async () => {
  await assert.rejects(convert("does-not-exist"), { code: "ENOENT" });
});
