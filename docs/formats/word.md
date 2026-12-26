# Word

For `.docx`, `.docm`, `.dotx` and `.dotm` files.

```diff
 # Terms
-Payment is due in 30 days.
+Payment is due in 14 days.
 | Service | Price |
 | Support | {+200+} |
```

## What it shows

- One line for each paragraph, with `#` for headings and `-` for lists.
- One line for each table row, with `<br>` between the paragraphs of a cell.
- Tracked changes: `{+inserted+}` and `[-deleted-]`, like `git diff --word-diff`.
- Links, and the names of images, charts, SmartArt and embedded files.
- Comments, footnotes, endnotes, headers and footers, each in its section.
- Every part of the file with its size and checksum. If only the styles change, `word/styles.xml` is what you see.

## What it does not show

- Fonts, colors, sizes, margins and other formats. You only see that a part changed, not how.
- The numbers of lists, and fields such as page numbers beyond their last result.
- Text inside charts and SmartArt.
- The author and date of tracked changes.
- Old `.doc` files and files with a password.

## How it was checked

Compared line by line with python-docx 1.2.0, on the 160 files of the [test collection](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data) of Apache POI, which includes damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 130 |
| Different | 1 |
| Only python-docx could read it | 1 |
| Only unbinary could read it | 9 |
| Neither could | 19 |

- The different one, `unicode-path.docx`, has an extra ZIP field that gives one part the name of another. Python follows it and unbinary does not.
- `ExternalEntityInText.docx` has a DOCTYPE, which unbinary does not read for safety.
- Most of the 9 are templates and files with macros, which python-docx does not open. Those have not been compared.

To repeat it, see [verify](../../verify/README.md).
