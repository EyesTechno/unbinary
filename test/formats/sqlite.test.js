import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { convert } from "../../src/convert.js";
import { contentOf, convertBytes, temporaryFolder } from "../helpers.js";

function makeDatabase(t, sql) {
  const path = join(temporaryFolder(t), "file.db");
  const database = new DatabaseSync(path);
  database.exec(sql);
  database.close();
  return readFileSync(path);
}

test("shows the schema and the rows, with exact values", async (t) => {
  const file = makeDatabase(
    t,
    `PRAGMA user_version = 7;
     CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT, score REAL, photo BLOB);
     CREATE INDEX by_name ON users(name);
     INSERT INTO users VALUES (2, 'O''Neil', 1, x'00ff'), (1, 'a' || char(0, 10) || 'b', 0.1, zeroblob(33)),
       (9007199254740993, NULL, 1e300, ''), (4, char(65279), -2.5, 5);`,
  );
  assert.deepEqual(await contentOf(t, file), [
    "== Schema",
    "PRAGMA user_version = 7;",
    "CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT, score REAL, photo BLOB);",
    "CREATE INDEX by_name ON users(name);",
    "",
    "== Table: users",
    "id: 1 | name: 'a\\u{0}\\nb' | score: 0.1 | photo: blob of 33 bytes 7f9c9e31ac8256ca",
    "id: 2 | name: 'O''Neil' | score: 1.0 | photo: x'00ff'",
    "id: 4 | name: '\\u{feff}' | score: -2.5 | photo: 5",
    "id: 9007199254740993 | name: NULL | score: 1e+300 | photo: ''",
  ]);
});

test("sorts by primary key, whatever the order in the file", async (t) => {
  const create = "CREATE TABLE t(a TEXT COLLATE NOCASE, b, PRIMARY KEY (b, a));";
  const one = makeDatabase(t, `${create} INSERT INTO t VALUES ('x', 2), ('b', 1), ('a', 1);`);
  const other = makeDatabase(t, `${create} INSERT INTO t VALUES ('a', 1), ('x', 2), ('b', 1);`);
  const lines = await contentOf(t, one);
  assert.deepEqual(lines.slice(-3), ["a: 'a' | b: 1", "a: 'b' | b: 1", "a: 'x' | b: 2"]);
  assert.deepEqual(await contentOf(t, other), lines);
});

test("reads odd names and other encodings", async (t) => {
  const file = makeDatabase(t, `PRAGMA encoding = 'UTF-16le'; CREATE TABLE "a ""b"("c ""d", "select"); INSERT INTO "a ""b" VALUES ('ñ', '€');`);
  assert.deepEqual((await contentOf(t, file)).slice(-2), ['== Table: a "b', `c "d: 'ñ' | select: '€'`]);
});

test("does not run generated columns, views or virtual tables", async (t) => {
  const file = makeDatabase(
    t,
    `CREATE TABLE t(a, b AS (a + 1)); INSERT INTO t VALUES (1);
     CREATE VIEW v AS SELECT load_extension('x');
     CREATE TABLE f(a_column_with_a_long_name);`,
  );
  // As if made by a program with a module that Node does not have.
  const [before, after] = ["CREATE TABLE f(a_column_with_a_long_name)", "CREATE VIRTUAL TABLE f USING unknown(abc)"];
  assert.equal(before.length, after.length);
  file.write(after, file.indexOf(before));
  const lines = await contentOf(t, file);
  assert.ok(lines.includes("a: 1"));
  assert.ok(lines.includes(`${after};`));
  assert.ok(!lines.includes("== Table: f"));
  assert.ok(!lines.includes("== Table: v"));
});

test("reads a database in WAL mode without writing next to it", async (t) => {
  const folder = temporaryFolder(t);
  const path = join(folder, "file.db");
  writeFileSync(path, makeDatabase(t, "PRAGMA journal_mode = WAL; CREATE TABLE t(a); INSERT INTO t VALUES (1);"));
  const { text } = await convert(path);
  assert.match(text, /^a: 1$/m);
  assert.deepEqual(readdirSync(folder), ["file.db"]);
});

test("reads a large table to the end", async (t) => {
  const file = makeDatabase(
    t,
    `CREATE TABLE t(id INTEGER PRIMARY KEY, a TEXT);
     INSERT INTO t SELECT value, hex(randomblob(40)) FROM (
       WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 50000) SELECT value FROM n);`,
  );
  assert.match((await contentOf(t, file)).at(-1), /^id: 50000 /);
});

test("says why a damaged database cannot be read", async (t) => {
  const file = makeDatabase(t, "CREATE TABLE t(a); INSERT INTO t VALUES (1);");
  file.fill(0xff, 100, 2000);
  const { text, problem } = await convertBytes(t, file);
  assert.match(problem, /^SQLite says "/);
  assert.equal(text.split("\n").length, 2);
  assert.ok(!existsSync("copy"));
});
