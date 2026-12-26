# SQLite

For `.sqlite`, `.sqlite3`, `.db` and `.db3` files.

```diff
 == Table: users
-id: 2 | name: 'Bob' | role: 'user'
+id: 2 | name: 'Bob' | role: 'admin'
 id: 3 | name: 'Eve' | role: NULL
+id: 4 | name: 'Cara' | role: 'user'
```

## What it shows

- The SQL of every table, index, view and trigger, and the `user_version` and `application_id`.
- One line for each row, in the order of the primary key. Without one, in the order of the file.
- Exact values: text in quotes, `1.0` for a real number and `1` for an integer. Binary data over 32 bytes is a checksum.
- The rows of R-tree indexes, in the order of their number.

## What it does not show

- Changes still in a `-wal` or `-journal` file. Git does not store them with the database either. To include them, run `PRAGMA wal_checkpoint(TRUNCATE);` before the commit.
- The internal tables of full text search (FTS3, FTS4 and FTS5) and of R-tree, because a small edit changes most of what they have. A line says which ones. The text that was indexed is there, in the table that ends in `_content`.
- The rows of other virtual tables. The tables where they keep their data are there.
- The values of generated columns.
- Databases with a password, such as the ones of SQLCipher.

It opens a temporary copy as read only, without extensions, and deletes it.

## How it was checked

Compared line by line with the `sqlite3` module of Python 3.13, on 120 different SQLite files up to 11 MB, that come with macOS 27.2 and the programs of one computer. 9 of them have full text search or R-tree.

| Result | Files |
| --- | --- |
| Equal | 119 |
| Only unbinary could read it | 1 |

The last one, `factory_minimum.db`, has an R-tree with blocks that are too small, which SQLite does not read. For the others, the rows of each R-tree were the same as the ones that SQLite gives, also in one made with 20,000 rows and 3 dimensions.

To repeat it, see [verify](../../verify/README.md).
