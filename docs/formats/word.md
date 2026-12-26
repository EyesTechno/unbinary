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
- The titles, labels and values of charts, and the text of SmartArt as a list, under their name:

  ```diff
   [word/charts/chart1.xml]
     Sales by region
  -  2024 (bar): North = 120 | South = 80
  +  2024 (bar): North = 125 | South = 80
  ```

- Comments, footnotes, endnotes, headers and footers, each in its section.
- Styles, one in each line, with the font, size, color, spacing, borders and the rest of what they set:

  ```diff
  -Title (paragraph, based on Normal): font Arial, 20 pt, bold, color 2F5496 (theme accent1 shade BF)
  +Title (paragraph, based on Normal): font Arial, 24 pt, bold, color 2F5496 (theme accent1 shade BF)
  ```

- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- Every part of the file with its size and checksum. If only an image changes, its part is what you see.

## What it does not show

- Formats that are not in a style, such as one word in bold, and margins. You only see that a part changed, not how.
- Which style a paragraph uses, other than headings and lists, and what styles say about the menus of Word.
- The numbers of lists, and fields such as page numbers beyond their last result.
- The formats and shapes added to charts, and the values of the newest kinds, such as waterfall charts. The values are the ones that the program saved for the chart, not the ones of the workbook inside.
- The author and date of tracked changes.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password. Old `.doc` files have [their own page](word-old.md).

## How it was checked

Compared line by line with python-docx 1.2.0, on the 160 files of the [test collection](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data) of Apache POI and the 2317 of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 2378 |
| Different | 7 |
| Only python-docx could read it | 1 |
| Only unbinary could read it | 58 |
| Neither could | 33 |

- 2 of the different ones, both called `unicode-path.docx`, have an extra ZIP field that gives one part the name of another. Python follows it and unbinary does not.
- 3 have lists with more than 9 levels, which Word does not allow. unbinary shows them as level 9.
- The other 2 are damaged: one uses the same id for two parts, and the other has an attribute without its prefix.
- python-docx has no functions for charts and SmartArt, so the script takes their text from the XML.
- `ExternalEntityInText.docx` has a DOCTYPE, which unbinary does not read for safety.
- Of the 58, some are templates and files with macros, which python-docx does not open, and most of the others lack a part. Those have not been compared.

To repeat it, see [verify](../../verify/README.md).
