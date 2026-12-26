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

## What it does not show

- Changes still in a `-wal` or `-journal` file. Git does not store them with the database either. To include them, run `PRAGMA wal_checkpoint(TRUNCATE);` before the commit.
- The rows of virtual tables, such as full text search. The tables where they keep their data are there.
- The values of generated columns.
- Databases with a password, such as the ones of SQLCipher.

It opens a temporary copy as read only, without extensions, and deletes it.

## How it was checked

Compared line by line with the `sqlite3` module of Python 3.13, on the 103 SQLite files that come with macOS 27.2 and the applications of one computer, up to 11 MB: all 103 were equal.

To repeat it, see [verify](../../verify/README.md).
