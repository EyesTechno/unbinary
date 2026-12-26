# ZIP

For `.zip`, `.jar`, `.war`, `.ear`, `.aar`, `.apk`, `.whl`, `.nupkg`, `.vsix` and `.xpi` files.

```diff
 == Parts
 META-INF/MANIFEST.MF 81 bytes 5d1a1e2f0c5a0e0b
-com/example/Price.class 2214 bytes 131f2bebab5912b5
+com/example/Price.class 2290 bytes 89459477ea7d0a16
+com/example/Tax.class 904 bytes 0c4f7a1d3e5b9a27
```

## What it shows

- One line for each file inside, by name, with its size once unpacked and the start of its SHA-256.
- If two ZIP files have the same content but not the same bytes, only the checksum at the end changes. That happens when they were made at another time or with another compression.

## What it does not show

- The content of the files, also if one is another ZIP.
- Empty folders, dates, permissions, comments, and a file that has the same name as a later one.
- Files with a password, or with a compression other than Deflate.
- The right letters of names in old encodings: `æ` can be `�`. Names in UTF-8 are right.

## How it was checked

Compared line by line with the `zipfile` module of Python 3.13, on the 147 different files with these extensions on one computer, most of them `.jar`, up to 54 MB:

| Result | Files |
| --- | --- |
| Equal | 146 |
| Different | 1 |

The different one, `zip_cp437_header.zip` from the tests of Python, has a name in an old encoding.

To repeat it, see [verify](../../verify/README.md).
