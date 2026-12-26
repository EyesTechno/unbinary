# Word 97 to 2003

For `.doc` and `.dot` files. From version 0.2.0.

```diff
 # Terms
-Payment is due in 30 days.
+Payment is due in 14 days.
 | Service | Price |
 | Support | {+200+} |
```

## What it shows

The lines are like the ones of [`.docx` files](word.md):

- One line for each paragraph, with `#` for headings and `-` for lists.
- One line for each table row, with `<br>` between the paragraphs of a cell.
- Tracked changes: `{+inserted+}` and `[-deleted-]`, like `git diff --word-diff`.
- Links, and `[picture]` and `[drawing]` where there is one.
- Footnotes, endnotes, comments, headers and footers, and text boxes, each in its section. Notes and comments have a number by their order.
- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- Every part of the file with its size and checksum. The text and most formats are in `WordDocument` and `1Table`, and pictures in `Data`.

## What it does not show

- Fonts, colors, styles and other formats, and margins. You only see that a part changed, not how.
- The numbers of lists, and fields such as page numbers beyond their last result.
- Which picture is in each place, and the text of charts and embedded files. The code of macros has its own parts.
- The author and date of tracked changes, and the ones of whole rows.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password, and the ones of Word 95 and before.

Some files with this name are web pages, RTF or `.docx` files. unbinary looks at the content, so it shows the last two as [RTF](rtf.md) and [Word](word.md), and web pages as text.

Word can save in another order what did not change, so the checksums of the parts can change even if you only save the file.

## How it was checked

Compared line by line with Apache POI 5.4.1, and with olefile 0.47 for the parts, on the 583 files in the tests of [Apache POI](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data), [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 424 |
| Different | 18 |
| Only Apache POI could read it | 2 |
| Only unbinary could read it | 15 |
| Neither could | 124 |

- POI gives the text, its formats, and the style, list and table of each paragraph. The script reads the places of notes, headers and boxes and the number of each style on its own, because POI does not give them.
- In most of the different ones, POI gives a paragraph the style or the table of the one next to it, or no list when it comes from its style. The words are the same.
- The 2 that only POI could read are damaged on purpose.
- Of the 124, 29 are from Word 95 or before and 4 have a password. The rest are damaged or are not Word files.
- The words were also compared with the ones of antiword 0.37 and of textutil in macOS. What they have and unbinary does not is what it leaves out on purpose: the numbers of lists and what fields do.

To repeat it, see [verify](../../verify/README.md).
