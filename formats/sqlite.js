import { sha256 } from "../src/checksum.js";
import { Unreadable } from "../src/limits.js";

const SHORT_BLOB = 32;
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

  const tables = database.prepare("PRAGMA table_list").all();
  tables.sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const { schema: owner, name, type } of tables) {
    // Virtual tables run code of their own, and views only repeat data.
    if (owner !== "main" || name === "sqlite_schema" || (type !== "table" && type !== "shadow")) continue;
    yield "";
    yield `== Table: ${name}`;
    yield* tableLines(database, name, decoder);
  }
}

function* tableLines(database, table, decoder) {
  // Generated columns (hidden) are left out, because reading them runs their expressions.
  const columns = database
    .prepare(`PRAGMA table_xinfo(${quote(table)})`)
    .all()
    .filter(({ hidden }) => hidden === 0);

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
  return `blob of ${value.length} bytes ${sha256(value).slice(0, 16)}`;
}

// With ".0", to tell a real number from an integer.
const showWholeReal = (value) => (/e/.test(String(value)) ? String(value) : `${value}.0`);

const quote = (name) => `"${name.replaceAll('"', '""')}"`;
