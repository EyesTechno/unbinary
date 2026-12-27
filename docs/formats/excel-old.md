# Excel 97 to 2003

For `.xls` and `.xlt` files, also the ones of Excel 5 and 95. From version 0.2.0.

```diff
 == Sheet: Budget
 A: Team | B: Cost | C: Since
-A: Infra | B: 500 | C: 2024-01-31
+A: Infra | B: 950 | C: 2024-01-31
-A: Total | B: =SUM(B2:B[row-1]) -> 1700
+A: Total | B: =SUM(B2:B[row-1]) -> 2150
 [frozen] 1 row
```

## What it shows

The lines are like the ones of [`.xlsx` files](excel.md):

- One line for each row, with the letter of each column and without row numbers. Empty rows are counted.
- Formulas, with the last value that Excel saved after `->`. The file stores them in pieces, and unbinary puts them together again. The rows next to a formula are said from its own one, such as `B[row-1]`.
- Dates and times instead of the numbers that Excel stores.
- Comments, names, links, merged cells, hidden rows and columns, frozen rows, and which sheets are hidden, protected, charts or have macros of Excel 4.
- The text of shapes, text boxes and buttons, such as `[shape] Do not edit`, after the comments of each sheet.
- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- Its macros, embedded files and other parts with their size and checksum, and two lines for the rest: `(text and formats)` and `(settings and properties)`. If only the colors changed, the first one is what you see.

## What it does not show

- Formats of cells, conditional formats, validation rules, filters, charts, pivot tables, pictures and shapes without text. If only one of these changes, you only see the new checksum of `(text and formats)`.
- The code of macros. You see that its part changed.
- The spaces that someone wrote in a formula. A formula that it does not understand is `=?`, with its value.
- The passwords of protected sheets, or if one changed.
- How Excel would show a number: it is `0.21`, not `21 %`.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password, and the ones of Excel 4 and before.

Some files with this name are web pages, text or `.xlsx` files. unbinary looks at the content, so it shows the last ones as [Excel](excel.md) and the others as text.

Excel writes the date and the last user on every save, so some checksums change even if you only save the file.

## How it was checked

Compared line by line with xlrd 2.0.1 for the values, Apache POI 5.4.1 for formulas and properties, and olefile 0.47 for the parts, on the 806 files in the tests of [Apache POI](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data), [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 679 |
| Different | 38 |
| Only the other programs could read it | 0 |
| Only unbinary could read it | 25 |
| Neither could | 64 |

- In 19 of the different ones, POI shows whole columns without their `$`, as `A:F` and not `$A:$F`.
- In 4, POI fails with data tables, and in other 4 it leaves out the name of the file or program that a formula uses.
- In 3, POI changes the name of another file, or the result is a zero with a minus sign in another 3.
- The other 5 have a sheet of macros, which xlrd does not read, a formula stored in the way of an older version, a damaged formula, or a whole sheet as a range.
- Of the 25, 9 are from Excel 5 or 95. POI does not read them, but their values are equal to the ones of xlrd. Their formulas have not been compared.
- These files were compared before unbinary showed the text of shapes. That text was compared with the records of 3 files made for it with LibreOffice and POI, and all are equal.
- The tests of unbinary have more formulas, in files made for them.

To repeat it, see [verify](../../verify/README.md).
