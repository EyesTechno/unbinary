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
  const file = makeDatabase(
    t,
    `PRAGMA encoding = 'UTF-16le'; CREATE TABLE "a ""b"("c ""d", "select"); INSERT INTO "a ""b" VALUES ('ñ', '€');`,
  );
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

// A database with an index, as if made by a program with a module that Node does not have.
function makeIndex(t, name, module, options, sql) {
  const after = `CREATE VIRTUAL TABLE ${name} USING ${module}(${options})`;
  const before = `CREATE TABLE ${name}(`.padEnd(after.length - 1, "x") + ")";
  const file = makeDatabase(t, `${before}; ${sql}`);
  file.write(after, file.indexOf(before));
  return file;
}

test("leaves out the internal data of text indexes, but not the text", async (t) => {
  const modules = { fts5: ["data", "idx", "docsize"], fts4: ["segments", "segdir", "docsize", "stat"] };
  for (const [module, names] of Object.entries(modules)) {
    const parts = names.map((name) => `docs_${name}`);
    const tables = parts.map((part) => `CREATE TABLE ${part}(a); INSERT INTO ${part} VALUES (1);`).join("");
    const content =
      "CREATE TABLE docs_content(id INTEGER PRIMARY KEY, c0); INSERT INTO docs_content VALUES (1, 'Hello');";
    const lines = await contentOf(t, makeIndex(t, "docs", module, "body", tables + content));
    assert.deepEqual(lines.slice(lines.indexOf("")), [
      "",
      "== Index: docs",
      `Not shown, because small edits change all of it: ${parts.join(", ")}`,
      "",
      "== Table: docs_content",
      "id: 1 | c0: 'Hello'",
    ]);
  }
});

// A block of an R-tree: how many levels are below, and its rows as [number, ...limits].
function treeNode(levels, rows, write = "writeFloatBE") {
  const size = 8 + (rows[0].length - 1) * 4;
  const block = Buffer.alloc(4 + rows.length * size + 10);
  block.writeUInt16BE(levels, 0);
  block.writeUInt16BE(rows.length, 2);
  for (const [index, [id, ...limits]] of rows.entries()) {
    block.writeBigInt64BE(BigInt(id), 4 + index * size);
    for (const [at, limit] of limits.entries()) block[write](limit, 12 + index * size + at * 4);
  }
  return `x'${block.toString("hex")}'`;
}
const nodes = (...blocks) =>
  `CREATE TABLE places_node(nodeno INTEGER PRIMARY KEY, data);
   INSERT INTO places_node VALUES ${blocks.map((block, index) => `(${index + 1}, ${block})`).join(", ")};`;

test("shows the rows of an R-tree by number, whatever its shape", async (t) => {
  const more =
    "CREATE TABLE places_rowid(rowid INTEGER PRIMARY KEY, nodeno, a0); INSERT INTO places_rowid VALUES (5, 2, 'Home');";
  const expected = [
    "",
    "== Index: places",
    "Not shown, because small edits change all of it: places_node",
    "id: -2 | low: 1.0 | high: 1.5",
    "id: 5 | low: -0.0 | high: 9.0",
    "",
    "== Table: places_rowid",
    "rowid: 5 | a0: 'Home'",
  ];
  const [one, two] = [
    [5, -0, 9],
    [-2, 1, 1.5],
  ];
  const shapes = [
    [treeNode(0, [one, two])],
    [
      treeNode(1, [
        [3, 0, 9],
        [2, 1, 2],
      ]),
      treeNode(0, [two]),
      treeNode(0, [one]),
    ],
  ];
  for (const shape of shapes) {
    const lines = await contentOf(
      t,
      makeIndex(t, "places", "rtree", "id, low, high, +name TEXT", nodes(...shape) + more),
    );
    assert.deepEqual(lines.slice(lines.indexOf("")), expected);
  }

  const integers = makeIndex(t, "places", "rtree_i32", "id,a,b", nodes(treeNode(0, [[1, -5, 7]], "writeInt32BE")));
  assert.equal((await contentOf(t, integers)).at(-1), "id: 1 | a: -5 | b: 7");
});

test("says when an R-tree is damaged or contains itself", async (t) => {
  for (const block of [
    treeNode(1, [[1, 0, 0]]),
    treeNode(1, [[7, 0, 0]]),
    treeNode(0, [[1, 0, 0]]).slice(0, 14) + "'",
    "'text'",
  ]) {
    const lines = await contentOf(t, makeIndex(t, "places", "rtree", "id, low, high", nodes(block)));
    assert.equal(lines.at(-1), "Its rows cannot be read");
  }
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
