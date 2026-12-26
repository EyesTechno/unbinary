# tar and gzip

For `.tar`, `.tgz`, `.gz` and `.svgz` files, also `.tar.gz`.

```diff
 == Files
 package/README.md 644 2214 bytes 131f2bebab5912b5
-package/index.js 644 905 bytes 89459477ea7d0a16
+package/index.js 755 921 bytes 0c4f7a1d3e5b9a27
+package/latest.js 777 link to index.js
```

## What it shows

- One line for each file, by name, with its permissions, its size and the start of its SHA-256. Also folders, links and other types.
- The comment of the whole file, where `git archive` writes the commit.
- For a `.gz` with a single file inside: its text, line by line, or its size and checksum if it is not UTF-8 text.

If only dates or owners change, or how it was compressed, just the checksum at the end is different.

## What it does not show

- The content of the files in a tar, also if one is another tar.
- Dates, owners, extended attributes, and the name and date in the header of a `.gz`.
- The holes of files that have them. Their checksum is of the data without holes, and the line says so.
- Other types of compression, such as bzip2, xz and Zstandard.

## How it was checked

Compared line by line with the `tarfile` and `gzip` modules of Python 3.13, on 150 different files: the ones on one computer with macOS 27.2, 20 packages of npm and 15 of PyPI.

| Result | Files |
| --- | --- |
| Equal | 145 |
| Different | 1 |
| Only Python could read it | 1 |
| Neither could | 3 |

- The different one is `testtar.tar`, from the tests of Python. Four of its files have holes, and Python fills them with zeros. The other lines are equal.
- `recursion.tar`, from the same tests, is cut in the middle of a file.
- The other 3 are logs that macOS had not finished writing.

To repeat it, see [verify](../../verify/README.md).
