"""Compares with the sqlite3 module of Python, which has its own copy of SQLite."""

import hashlib
import math
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path

import common


TREE = ["node", "parent", "rowid"]
FTS = ["segments", "segdir", "docsize", "stat"]
INTERNAL = {"fts3": FTS, "fts4": FTS, "fts5": ["data", "idx", "docsize"], "rtree": TREE, "rtree_i32": TREE}


def reference(path):
    with tempfile.TemporaryDirectory() as folder:
        # A copy, because opening some databases writes files next to them.
        copy = shutil.copyfile(path, Path(folder) / "copy.db")
        database = sqlite3.connect(copy)
        try:
            return list(lines(database))
        finally:
            database.close()


def lines(database):
    database.text_factory = lambda raw: raw.decode("utf-8", "replace")
    query = lambda sql: database.execute(sql).fetchall()
    quote = lambda name: '"' + name.replace('"', '""') + '"'
    yield "== Schema"
    for name in ["user_version", "application_id"]:
        if value := query(f"PRAGMA {name}")[0][0]:
            yield f"PRAGMA {name} = {value};"
    schema = query("SELECT type, name, sql FROM sqlite_master")
    schema.sort(key=lambda row: (row[0] != "table", row[1].encode(), row[0]))
    for _, _, sql in schema:
        if sql:
            yield from f"{sql};".replace("\r\n", "\n").split("\n")
    names = {name for _, name, _ in schema}
    hidden = {}
    for kind, name, sql in schema:
        if kind != "table":
            continue
        if virtual := re.match(r"CREATE VIRTUAL TABLE.*?\bUSING\s+[\"'`\[]?(\w+)", sql or "", re.I | re.S):
            module = virtual[1].lower()
            hidden[name] = (module, [f"{name}_{part}" for part in INTERNAL.get(module, []) if f"{name}_{part}" in names])
    more = set()
    for name, (module, parts) in hidden.items():
        if "rowid" in INTERNAL.get(module, []) and len(columns_of(query, quote, name)) > coordinates(query, quote, name, module) + 1:
            more.add(parts.pop())
    skipped = {part for _, parts in hidden.values() for part in parts}
    for kind, name, sql in schema:
        if kind != "table" or name in skipped:
            continue
        if name in hidden:
            module, parts = hidden[name]
            if module in INTERNAL:
                yield from ["", f"== Index: {name}"]
                if parts:
                    yield f"Not shown, because small edits change all of it: {', '.join(parts)}"
                if f"{name}_node" in parts:
                    # SQLite itself reads the rows here.
                    columns = columns_of(query, quote, name)[: coordinates(query, quote, name, module) + 1]
                    for row in sorted(query(f"SELECT {', '.join(map(quote, columns))} FROM {quote(name)}")):
                        yield " | ".join(f"{'id' if i == 0 else columns[i]}: {show(value)}" for i, value in enumerate(row))
            continue
        yield ""
        yield f"== Table: {name}"
        columns = [row for row in query(f"PRAGMA table_xinfo({quote(name)})") if row[6] == 0]
        if name in more:
            columns = [row for row in columns if row[1] != "nodeno"]
        rows = query(f"SELECT {', '.join(quote(row[1]) for row in columns)} FROM {quote(name)}")
        keys = [index for _, index in sorted((row[5], i) for i, row in enumerate(columns) if row[5])]
        if keys:
            rows.sort(key=lambda row: [order(row[index]) for index in keys])
        for row in rows:
            yield " | ".join(f"{column[1]}: {show(value)}" for column, value in zip(columns, row))


def columns_of(query, quote, table):
    return [row[1] for row in query(f"PRAGMA table_xinfo({quote(table)})") if row[6] == 0]


def coordinates(query, quote, table, module):
    """How many columns are limits. The others start with a "+" in the SQL."""
    sql = query(f"SELECT sql FROM sqlite_master WHERE name = {quote(table).replace(chr(34), chr(39))}")[0][0]
    return len(columns_of(query, quote, table)) - 1 - len(re.findall(r",\s*\+", sql))


def order(value):
    """The order of SQLite: empty, numbers, text, bytes."""
    if value is None:
        return (0, 0)
    if isinstance(value, (int, float)):
        return (1, value)
    return (2, value.encode()) if isinstance(value, str) else (3, value)


def show(value):
    if value is None:
        return "NULL"
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    if isinstance(value, bytes):
        if len(value) <= 32:
            return f"x'{value.hex()}'"
        return f"blob of {len(value)} bytes {hashlib.sha256(value).hexdigest()[:16]}"
    if isinstance(value, float):
        if math.isinf(value):
            return "Infinity" if value > 0 else "-Infinity"
        text = common.number(value)
        return text if "e" in text or "." in text else f"{text}.0"
    return str(value)


if __name__ == "__main__":
    common.main(reference)
