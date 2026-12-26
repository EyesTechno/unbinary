import { checksum } from "../src/checksum.js";
import { Unreadable } from "../src/limits.js";
import { compareTexts } from "../src/order.js";

const SHORT_BLOB = 32;
const MAX_LEVELS = 40;
const VIRTUAL = /^CREATE VIRTUAL TABLE .*?\bUSING\s+["'`[]?(\w+)["'`\]]?\s*(?:\((.*)\))?/is;
// The tables where each type of index keeps data that only makes sense to SQLite.
const TREE = ["node", "parent", "rowid"];
const INTERNAL = {
  fts3: ["segments", "segdir", "docsize", "stat"],
  fts4: ["segments", "segdir", "docsize", "stat"],
  fts5: ["data", "idx", "docsize"],
  rtree: TREE,
  rtree_i32: TREE,
  geopoly: TREE,
};
const ENCODINGS = { "UTF-8": "utf-8", "UTF-16le": "utf-16le", "UTF-16be": "utf-16be" };

export default {
  id: "sqlite",
  title: "SQLite",
  extensions: ["sqlite", "sqlite3", "db", "db3"],

  matches: ({ bytes }) => bytes.toString("latin1", 0, 16) === "SQLite format 3\0" && bytes.length >= 512,

  *lines(file) {
    // Only here, because Node warns when it loads this module.
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    // Git only stores the main file. In a copy with its journal mode turned off, SQLite reads just
    // that, and does not leave other files next to the original.
    const bytes = Buffer.from(file.bytes);
    bytes[18] = 1;
    bytes[19] = 1;
    const database = new DatabaseSync(file.saveCopy(bytes), { readOnly: true, allowExtension: false });
    try {
      yield* databaseLines(database);
    } catch (error) {
      if (error.code === "ERR_SQLITE_ERROR") throw new Unreadable(`SQLite says "${error.message}"`);
      throw error;
    } finally {
      database.close();
    }
  },
};

function* databaseLines(database) {
  // The schema is not trusted either: no functions with side effects, no memory mapping and strict checks.
  for (const setting of ["trusted_schema = OFF", "query_only = ON", "cell_size_check = ON", "mmap_size = 0"]) {
    database.exec(`PRAGMA ${setting}`);
  }
  const pragma = (name) => database.prepare(`PRAGMA ${name}`).get()[name];
  const decoder = new TextDecoder(ENCODINGS[pragma("encoding")], { ignoreBOM: true });

  yield "== Schema";
  for (const name of ["user_version", "application_id"]) {
    if (pragma(name) !== 0) yield `PRAGMA ${name} = ${pragma(name)};`;
  }
  const schema = database
    .prepare("SELECT type, name, sql FROM sqlite_schema ORDER BY type = 'table' DESC, name, type")
    .all();
  for (const { sql } of schema) {
    if (sql) yield* `${sql};`.split(/\r?\n/);
  }

  const indexes = findIndexes(schema);
  const tables = database.prepare("PRAGMA table_list").all();
  tables.sort((a, b) => compareTexts(a.name, b.name));
  for (const { schema: owner, name, type } of tables) {
    if (owner !== "main") continue;
    const index = indexes.find((item) => item.name === name);
    if (index) yield* indexLines(database, index, decoder);
    if (indexes.some(({ parts }) => parts.includes(name))) continue;
    // Virtual tables run code of their own, and views only repeat data.
    if (name === "sqlite_schema" || (type !== "table" && type !== "shadow")) continue;
    yield "";
    yield `== Table: ${name}`;
    // Where the rows of an R-tree are inside it is not something that people write.
    const isOfTree = indexes.some(({ extra }) => extra === name);
    yield* tableLines(database, name, decoder, isOfTree ? "nodeno" : undefined);
  }
}

// The tables for searching, with the names of the ones that hold their data.
function findIndexes(schema) {
  const tables = new Set(schema.map(({ name }) => name));
  return schema.flatMap(({ name, sql }) => {
    const [, word = "", options = ""] = VIRTUAL.exec(sql ?? "") ?? [];
    const module = word.toLowerCase();
    if (!Object.hasOwn(INTERNAL, module)) return [];
    // An R-tree can have more columns of its own, in the table with its rows.
    const hasExtra = module === "geopoly" || (INTERNAL[module] === TREE && /,\s*\+/.test(options));
    const extra = hasExtra ? `${name}_rowid` : undefined;
    const parts = INTERNAL[module]
      .map((part) => `${name}_${part}`)
      .filter((part) => tables.has(part) && part !== extra);
    return [{ name, module, options, parts, extra }];
  });
}

// A small edit changes most of the internal data of an index, so instead there is a line that says it. The text that
// was indexed is in another table, such as "docs_content".
function* indexLines(database, { name, module, options, parts }, decoder) {
  yield "";
  yield `== Index: ${name}`;
  if (parts.length > 0) yield `Not shown, because small edits change all of it: ${parts.join(", ")}`;
  if (!parts.includes(`${name}_node`)) return;

  const columns = options.split(",").map((column) => column.trim());
  const own = columns.slice(1).filter((column) => column[0] !== "+");
  const names = module === "geopoly" ? ["minX", "maxX", "minY", "maxY"] : own;
  const rows = readTree(database, `${name}_node`, names.length, module === "rtree_i32");
  if (!rows) {
    yield "Its rows cannot be read";
    return;
  }
  // The difference of two of these numbers can be too large for a comparison.
  rows.sort(([a], [b]) => Number(a > b) - Number(a < b));
  for (const [id, ...values] of rows) {
    const shown = values.map((value, index) => `${names[index]}: ${showValue(value, false, decoder)}`);
    yield [`id: ${id}`, ...shown].join(" | ");
  }
}

// The rows of an R-tree, from the blocks of its lowest level. Each one is a number of 8 bytes and its limits, of 4.
function readTree(database, table, width, areIntegers) {
  const find = database.prepare(`SELECT data FROM main.${quote(table)} WHERE nodeno = ?`);
  const size = 8 + width * 4;
  const seen = new Set();
  const rows = [];
  const visit = (number, level) => {
    const data = find.get(number)?.data;
    if (seen.has(number) || !(data instanceof Uint8Array) || data.length < 4) return false;
    seen.add(number);
    const block = Buffer.from(data.buffer, data.byteOffset, data.length);
    const below = level ?? block.readUInt16BE(0);
    const count = block.readUInt16BE(2);
    if (below > MAX_LEVELS || 4 + count * size > block.length) return false;
    for (let at = 4; at < 4 + count * size; at += size) {
      const id = block.readBigInt64BE(at);
      if (below > 0) {
        if (!visit(id, below - 1)) return false;
        continue;
      }
      const values = Array.from({ length: width }, (_, index) => {
        const from = at + 8 + index * 4;
        return areIntegers ? BigInt(block.readInt32BE(from)) : block.readFloatBE(from);
      });
      rows.push([id, ...values]);
    }
    return true;
  };
  return visit(1n) ? rows : undefined;
}

function* tableLines(database, table, decoder, except) {
  // Generated columns (hidden) are left out, because reading them runs their expressions.
  const columns = database
    .prepare(`PRAGMA table_xinfo(${quote(table)})`)
    .all()
    .filter(({ name, hidden }) => hidden === 0 && name !== except);

  // As bytes, because text can have a zero in the middle, where Node would cut it.
  const values = columns.map(({ name }, index) => {
    const column = quote(name);
    return `CASE typeof(${column}) WHEN 'text' THEN CAST(${column} AS BLOB) ELSE ${column} END AS v${index},
      typeof(${column}) = 'text' AS t${index}`;
  });
  // By primary key, so the order does not depend on how the file is stored. BINARY avoids custom orders.
  const key = columns.filter(({ pk }) => pk > 0).sort((a, b) => a.pk - b.pk);
  const order = key.length > 0 ? `ORDER BY ${key.map(({ name }) => `${quote(name)} COLLATE BINARY`).join(", ")}` : "";

  const rows = database.prepare(`SELECT ${values.join(", ")} FROM main.${quote(table)} ${order}`);
  rows.setReadBigInts(true);
  // Node 22 deletes a statement that nothing refers to, even in the middle of its rows.
  database.current = rows;
  for (const row of rows.iterate()) {
    yield columns
      .map(({ name }, index) => `${name}: ${showValue(row[`v${index}`], row[`t${index}`] === 1n, decoder)}`)
      .join(" | ");
  }
}

function showValue(value, isText, decoder) {
  if (value === null) return "NULL";
  if (isText) return `'${decoder.decode(value).replaceAll("'", "''")}'`;
  if (typeof value === "bigint") return String(value);
  if (typeof value === "number") return Number.isInteger(value) ? showWholeReal(value) : String(value);
  if (value.length <= SHORT_BLOB) return `x'${Buffer.from(value).toString("hex")}'`;
  return `blob of ${checksum(value)}`;
}

// With ".0", to tell a real number from an integer.
function showWholeReal(value) {
  if (Object.is(value, -0)) return "-0.0";
  return /e/.test(String(value)) ? String(value) : `${value}.0`;
}

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
