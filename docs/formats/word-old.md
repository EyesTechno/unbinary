# Word 97 to 2003

For `.doc` and `.dot` files. From version 0.2.0.

```diff
 # Terms
-Payment is due in 30 days.
+Payment is due in 14 days.
 | Service | Price |
 | Support | {+200+} |

 == Formats
 Page: A4, margins 2.54 cm, header 1.27 cm, footer 1.27 cm
+"14 days" in "Payment is due in 14 days.": bold
```

## What it shows

The lines are like the ones of [`.docx` files](word.md):

- One line for each paragraph, with `#` for headings and `-` for lists.
- One line for each table row, with `<br>` between the paragraphs of a cell.
- Tracked changes: `{+inserted+}` and `[-deleted-]`, like `git diff --word-diff`. A deleted paragraph mark, which joins a paragraph with the next one, is `[-¶-]`, and a new one, which cuts a paragraph in two, is `{+¶+}`.
- What somebody chose in the check boxes and lists of forms: `☒`, `☐` or the text of the list.
- Links, and `[picture]` and `[drawing]` where there is one.
- Footnotes, endnotes, comments, headers and footers, and text boxes, each in its section. Notes and comments go in the order of their marks in the text, without their number, so a new one does not change the rest.
- Formats that are not in a style, and the size and margins of the pages, in their own section like [in `.docx` files](word.md) (from version 0.3.0).
- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- Its pictures, which are all in one part, `Data`, its macros and embedded files with their size and checksum, and two lines for the rest: `(text and formats)` and `(settings and properties)`. If only a style changed, the first one is what you see.

## What it does not show

- The formats of comments and of the styles themselves, the ones of cells and whole tables, and the indents of lists. You only see that a part changed, not how.
- The formats of documents with more than a million parts with their own format, or 200,000 lines of formats.
- The numbers of lists, and what fields do. You only see their last result.
- The numbers of pages, also in the table of contents: they say `[number]`, because one new paragraph can change all of them.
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
| Equal | 410 |
| Different | 30 |
| Only Apache POI could read it | 1 |
| Only unbinary could read it | 17 |
| Neither could | 125 |

- POI gives the text, its formats, and the style, list and table of each paragraph. The script reads the places of notes, headers and boxes and the number of each style on its own, because POI does not give them.
- In most of the different ones, POI gives a paragraph the style, the formats or the table of the one next to it, or no list when it comes from its style. In others it does not use the font that the file has for text without one. The words are the same.
- For the formats, the script works letter by letter with what POI gives for each part of the text and for its styles. POI does not give borders, fills, tab stops, outline levels, the width of letters, or the places of headers and footers, so those are not compared. In half of the files the formats add 4 lines or fewer, and 30% more lines in all.
- To see that changes are shown, POI made one change in the first paragraph of 147 of the files. A change to bold, size or left margin was shown in all of them, to color in 141, to the indent in 137 and to the alignment in 119. In most of the rest, POI wrote the change in the way of Word 97 in a paragraph that also has the newer one, which is the one that counts.
- These files were compared before unbinary showed the choices in forms. Those were compared with the ones that POI finds in 2 files made for it with LibreOffice, and are equal.
- The one that only POI could read is damaged on purpose.
- Of the 125, 29 are from Word 95 or before and 4 have a password. The rest are damaged or are not Word files.
- The words were also compared with the ones of antiword 0.37 and of textutil in macOS. What they have and unbinary does not is what it leaves out on purpose: the numbers of lists and what fields do.

To repeat it, see [verify](../../verify/README.md).
