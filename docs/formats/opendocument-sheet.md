# OpenDocument sheet

For `.ods` and `.ots` files, from LibreOffice and others.

```diff
 == Sheet: Budget
 A: Team | B: Cost | C: Since
-A: Infra | B: 500 | C: 2024-01-31
+A: Infra | B: 950 | C: 2024-01-31
-A: Total | B: =SUM(B2:B[row-1]) -> 1700
+A: Total | B: =SUM(B2:B[row-1]) -> 2150
```

## What it shows

- One line for each row, with the letter of each column, the same as for [Excel](excel.md). It has no row numbers, so a new row is one new line and not a change in all the ones below. Empty rows are counted.
- Formulas, with the last value that the program saved after `->`. References are like `A1:B2`, without the `[.A1:.B2]` of the file, and the rows next to a formula are said from its own one, such as `B[row-1]`, as in [Excel](excel.md).
- All the digits of whole numbers that the file has, and 15 of decimals, as Excel and LibreOffice show. The results of formulas have 13, because LibreOffice calculates them again and the last ones can change.
- Text in quotes if it looks like something else, such as `"12"`.
- Merged cells, and hidden rows and columns, also the ones that a filter hides, after the rows of each sheet:

  ```diff
   [merged] A1:C1
  -[hidden] F:G
  +[hidden] F:G 12:15
  ```

- Comments, names, hidden sheets, and the copies of sheets of other files that LibreOffice keeps for its links.
- The text of shapes and text boxes, such as `[shape] Do not edit`, after the comments of each sheet.
- Charts after them, with the same lines as in [Excel](excel.md): the title, the cells, the name and the kind of each series, and the axes. A chart with its own values shows them:

  ```diff
   [chart] Costs by team
  -[series B2:B5 by A2:A5] Cost (bar)
  +[series B2:B9 by A2:A9] Cost (bar, stacked)
   [y axis] Euros, from 0 to 1000
  ```

- A row or a cell that is repeated more than 1000 times only once, with the number.
- The sheets of OpenOffice 1, from before OpenDocument, if the file has one of these extensions. Their charts do not show.
- Title, author, keywords and the rest of the properties of the document, with the ones that its author added.
- The parts of the file that the lines do not show, such as pictures and macros, with their size and checksum. All the others together have two lines, `(text and formats)` and `(settings and properties)`, because one change in the text changes many of them, and saving the file changes some. If only the colors changed, the first one is what you see.

## What it does not show

- Formats, column widths, validation rules, filters, shapes without text, the formats of charts, and pivot tables. You only see that something changed, not where or how.
- How the program would show a number: it is `0.21`, not `21 %`, and has no currency.
- Tracked changes, headers and footers.
- The code of macros.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password: only the parts. `.fods` files are text already, so git compares them on its own.

LibreOffice writes `meta.xml`, `settings.xml` and the thumbnail again on every save, so their checksums change even if you only save the file.

## How it was checked

Compared line by line with odfpy 1.4.1, on the 920 `.ods` and `.ots` files in the tests of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172), [ODF Toolkit](https://github.com/tdf/odftoolkit/tree/9fb07960d9a841cdb7a440d9f02f3da315f800a6) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 901 |
| Different | 2 |
| Only odfpy could read it | 0 |
| Only unbinary could read it | 17 |
| Neither could | 0 |

- One of the different ones has a formula with brackets that are not valid, and the other one a `-0`, which unbinary shows as `0`.
- Of the 17, 6 have a DOCTYPE in their manifest, which odfpy refuses, and 4 lack a part. Those have not been compared.
- odfpy gives the elements of the file. The script decides on its own how to show them.

To repeat it, see [verify](../../verify/README.md).
