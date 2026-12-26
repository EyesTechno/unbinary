import assert from "node:assert/strict";
import { test } from "node:test";
import format from "../../formats/mo.js";
import { contentOf, convertBytes } from "../helpers.js";

// The same messages in both orders of bytes. Made with msgfmt, for these tests.
const LITTLE = `3hIElQEAAAAEAAAAMAAAAFAAAAALAAAAcAAAAAEAAACcAAAAAQAAAKQAAACoAAAAAAAAANwAAAAZAAAA3QAAABgAAAD3AAAAEAAAABABAAAoAAAAIQEA
ABoAAABKAQAAGAAAAGUBAAANAAAAfgEAAAEAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAADAAAABwAAAIwBAACsAAAAwAAAAJMB
AAABAAAAAAAAABYAAAD/////qgEAAAEAAAAAAAAACgAAAAAAAAAKAAAA/////wAlbGx1IGZpbGUAJTxQUkl1NjQ+IGZpbGVzACVsdSBmaWxlACU8UFJJ
dTY0PiBmaWxlcwBtZW51BE9wZW4gIml0IglcAENvbnRlbnQtVHlwZTogdGV4dC9wbGFpbjsgY2hhcnNldD1VVEYtOAoAJWxsdSBmaWNoZXJvACVsbHUg
ZmljaGVyb3MAJWx1IGZpY2hlcm8AJWx1IGZpY2hlcm9zAEFicmlyCm1hw7FhbmEAUFJJdTY0ACUgZmlsZQAlPFBSSXU2ND4gZmlsZXMAJSBmaWNoZXJv
ACUgZmljaGVyb3MA`;
const BIG = `lQQS3gAAAAEAAAAEAAAAMAAAAFAAAAALAAAAcAAAAAEAAACcAAAAAQAAAKQAAACoAAAAAAAAANwAAAAZAAAA3QAAABgAAAD3AAAAEAAAARAAAAAoAAAB
IQAAABoAAAFKAAAAGAAAAWUAAAANAAABfgAAAAEAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAADAAAABwAAAYwAAACsAAAAwAAA
AZMAAAABAAAAAAAAABb/////AAABqgAAAAEAAAAAAAAACgAAAAAAAAAK/////wAlbGx1IGZpbGUAJTxQUkl1NjQ+IGZpbGVzACVsdSBmaWxlACU8UFJJ
dTY0PiBmaWxlcwBtZW51BE9wZW4gIml0IglcAENvbnRlbnQtVHlwZTogdGV4dC9wbGFpbjsgY2hhcnNldD1VVEYtOAoAJWxsdSBmaWNoZXJvACVsbHUg
ZmljaGVyb3MAJWx1IGZpY2hlcm8AJWx1IGZpY2hlcm9zAEFicmlyCm1hw7FhbmEAUFJJdTY0ACUgZmlsZQAlPFBSSXU2ND4gZmlsZXMAJSBmaWNoZXJv
ACUgZmljaGVyb3MA`;

const u32 = (...values) => Buffer.concat(values.map((value) => Buffer.from(new Uint32Array([value]).buffer)));

// A file from its messages as [id, text], in bytes.
function makeMo(...messages) {
  const parts = [];
  let at = 28 + messages.length * 16;
  const place = (content) => {
    const bytes = Buffer.from(content, "latin1");
    parts.push(bytes, Buffer.alloc(1));
    at += bytes.length + 1;
    return u32(bytes.length, at - bytes.length - 1);
  };
  const ids = messages.map(([id]) => place(id));
  const texts = messages.map(([, text]) => place(text));
  const header = u32(0x950412de, 0, messages.length, 28, 28 + messages.length * 8, 0, 0);
  return Buffer.concat([header, ...ids, ...texts, ...parts]);
}

test("shows the messages as in a .po file", async (t) => {
  for (const file of [LITTLE, BIG]) {
    assert.deepEqual(await contentOf(t, Buffer.from(file, "base64")), [
      'msgid ""',
      'msgstr "Content-Type: text/plain; charset=UTF-8\\n"',
      "",
      'msgid "%llu file"',
      'msgid_plural "%<PRIu64> files"',
      'msgstr[0] "%llu fichero"',
      'msgstr[1] "%llu ficheros"',
      "",
      'msgid "%lu file"',
      'msgid_plural "%<PRIu64> files"',
      'msgstr[0] "%lu fichero"',
      'msgstr[1] "%lu ficheros"',
      "",
      'msgctxt "menu"',
      'msgid "Open \\"it\\"\\t\\\\"',
      'msgstr ""',
      '"Abrir\\n"',
      '"mañana"',
      "",
      "#, c-format",
      'msgid "%<PRIu64> file"',
      'msgid_plural "%<PRIu64> files"',
      'msgstr[0] "%<PRIu64> fichero"',
      'msgstr[1] "%<PRIu64> ficheros"',
    ]);
  }
});

test("reads other encodings", async (t) => {
  const cases = {
    "ISO-8859-1": "ma\xf1ana",
    "windows-1252": "\x93a\x94",
    Shift_JIS: "\x93\xfa\x96\x7b",
    unknown: "\xf1",
  };
  const results = [];
  for (const [charset, text] of Object.entries(cases)) {
    const file = makeMo(["", `Content-Type: text/plain; charset=${charset}\n`], ["a", text]);
    results.push((await contentOf(t, file)).at(-1));
  }
  assert.deepEqual(results, ['msgstr "mañana"', 'msgstr "“a”"', 'msgstr "日本"', 'msgstr "ñ"']);
  assert.equal((await convertBytes(t, makeMo(["", ""]))).text.split("\n")[1], "== File");
});

test("says when one is damaged", async (t) => {
  const file = makeMo(["a", "b"]);
  const many = Buffer.from(file);
  many.writeUInt32LE(0xffffffff, 8);
  const special = Buffer.from(LITTLE, "base64");
  special.fill(0xfe, 0xc0, 0xc8);
  for (const bytes of [file.subarray(0, -3), many, special]) {
    assert.equal((await convertBytes(t, bytes)).problem, "the MO file is damaged");
  }
  const newer = Buffer.from(file);
  newer.writeUInt32LE(2 << 16, 4);
  assert.match((await convertBytes(t, newer)).problem, /version of gettext/);
});

test("does not keep the same long text in memory many times", () => {
  // Special messages that all point to the same megabyte.
  const [size, count] = [1_000_000, 200];
  const message = 48 + size;
  const list = message + 12;
  const header = u32(0x950412de, 1, 0, 48, 48, 0, 0, 0, 48, count, list, list);
  const bytes = Buffer.concat([
    header,
    Buffer.alloc(size, "a"),
    u32(48, size, 0xffffffff),
    u32(...Array(count).fill(message)),
  ]);
  const before = process.memoryUsage().arrayBuffers;
  assert.deepEqual(format.lines({ bytes }).next(), { value: "#, c-format", done: false });
  assert.ok(process.memoryUsage().arrayBuffers - before < 20 * size);
});
