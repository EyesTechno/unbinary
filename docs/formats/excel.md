# Excel

For `.xlsx`, `.xlsm`, `.xltx` and `.xltm` files.

```diff
 == Sheet: Budget
 A: Team | B: Cost | C: Since
-A: Infra | B: 500 | C: 2024-01-31
+A: Infra | B: 950 | C: 2024-01-31
-A: Total | B: =SUM(B2:B[row-1]) -> 1700
+A: Total | B: =SUM(B2:B[row-1]) -> 2150
```

## What it shows

- One line for each row, with the letter of each column. It has no row numbers, so a new row is one new line and not a change in all the ones below. Empty rows are counted.
- Formulas, with the last value that Excel saved after `->`. An error that somebody typed is only that, such as `#N/A`, although LibreOffice saves it as a formula.
- The rows next to a formula from its own one: `=B7*C7` in row 7 is `=B[row]*C[row]`, and `B6` there is `B[row-1]`. So a new row does not change the formulas of the ones below, and a formula that looks at another row does change. Cells more than 12 rows away or nearer to the start of the sheet than to the formula, rows with `$` and other sheets keep their number. [The page](https://eyestechno.github.io/unbinary/) shows all the numbers, because it has both versions.
- Dates and times instead of the numbers that Excel stores.
- All the digits of whole numbers, such as an account of 20, although Excel only shows 15. Decimals have 15, as in Excel, so `0.1+0.2` is `0.3` and not `0.30000000000000004`.
- Text in quotes if it looks like something else, such as `"12"`.
- Comments with their replies, notes, names, and which sheets are hidden, charts or have macros of Excel 4.
- Formats after the rows of each sheet, with the cells that have them, merged cells, and hidden rows and columns. If a whole column has a format, as in `[format D:D]`, its cells are only listed when one of them has another. The format of the cells that have nothing special is at the end:

  ```diff
  -[format B2:B9] number format 0.00
  +[format B2:B9] number format 0.00, bold, fill FFFF00
   [merged] A1:C1
   [hidden] F:G
  ```

- Conditional formats, validation rules, filters and tables, one in each line:

  ```diff
  -[conditional B2:B9] value > 100: fill FF0000
  +[conditional B2:B9] value > 200: fill FF0000
   [validation C2:C9] list "Yes,No", message "Is it paid?"
   [table Sales A1:C9] Region | Price | Total =[Price]*1.21 (sum)
  ```

- Where the links of cells go, frozen rows and columns, and what is protected (from version 0.2.0):

  ```diff
  -[link A2] https://example.com/2024
  +[link A2] https://example.com/2025
   [frozen] 1 row
  +[protected] with a password, allows to select locked cells, select unlocked cells, sort
  ```

- The text of shapes and text boxes, such as `[shape] Do not edit`, after the comments of each sheet.
- Charts after them: the title, one line for each series with its cells, its name and its kind, and the axes that have a title, limits or another scale. The values are the ones of the cells, so they are not repeated:

  ```diff
   [chart] Costs by team
  -[series B2:B5 by A2:A5] Cost (bar)
  +[series B2:B9 by A2:A9] Cost (bar, stacked)
   [x axis] Team
  -[y axis] Euros
  +[y axis] Euros, from 0 to 1000
  ```

- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- The parts of the file that the lines do not show, such as pictures and macros, with their size and checksum. All the others together have two lines, `(text and formats)` and `(settings and properties)`, because one change in the text changes many of them, and saving the file changes some. If there are charts, they have another line, `(charts)`, which also changes with their colors.

## What it does not show

- The views that somebody saved, with their own filters and pages.
- Widths of columns, windows that are split but not frozen, pivot tables, SmartArt, what a filter hides, and the details of data bars. You only see that something changed, not where or how.
- The colors and the rest of the formats of charts, the shapes added to them, and the series of the newest kinds, such as waterfall charts, which only show their title. The kinds have the names of the file: columns are `bar`, and bars are `bar, horizontal`.
- Formats of a part of the text of a cell, and the names of styles. The colors of the theme have a number, such as `theme 4`. The ones of the old palette of Excel show as what they are, such as `FF0000`.
- That a new column is only that: it moves the letters of all the ones after it, so their rows change.
- More than 50 groups of cells with the same format: it says how many are left. A new row moves the cells of the formats below it.
- The code of macros.
- The passwords of protected sheets, or if one changed. You only see that there is one.
- How Excel would show a number: it is `0.21`, not `21 %`.
- The new result of a formula, if the program that changed the file did not calculate it.
- The properties that change on every save: dates, the last user, and counts of words or versions. Nor the ones that LibreOffice adds to a file of Microsoft Office, such as `AppVersion`, if they have what Office writes there.
- Binary `.xlsb` files and files with a password. Old `.xls` files have [their own page](excel-old.md).

## How it was checked

Compared line by line with openpyxl 3.1.5, on the 372 files of the [test collection](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data) of Apache POI and the 567 of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 872 |
| Different | 13 |
| Only openpyxl could read it | 1 |
| Only unbinary could read it | 26 |
| Neither could | 27 |

- In 2 of the different ones, openpyxl changes the spaces of shared formulas. unbinary keeps them.
- In 3, openpyxl puts a color or a font where the file does not say any.
- In `simple-monthly-budget.xlsx`, openpyxl leaves out the data bars that end at a name, and in `stress002.xlsx` it shows line breaks as `_x000a_`.
- `overlapping-cell-styles.xlsx` has the same cells several times, `60825.xlsx` has a sheet without content that openpyxl leaves out, and `bug60858.xlsx` a date before 1900, which unbinary shows as a number.
- `universal-content.xlsx` and `tdf66668.xlsx` have comments without an author or in another order than the cells.
- `xlsx-corrupted.xlsx` has links between its parts that are damaged, so unbinary only lists the parts.
- openpyxl finds no sheets in files of the Strict variant, so those count as files that only unbinary could read.
- One of the equal ones takes openpyxl almost a minute, which is the limit of the script, so a slower computer can count it as one that only unbinary could read.
- The files of the table were compared before unbinary showed charts. The charts were compared with the XML of 46 files made for it with XlsxWriter, openpyxl and LibreOffice, and all are equal.
- openpyxl does not say which sheets have macros or keep all the names, so those come from the XML. So do the rules that only Excel 2010 and later understand, and the ranges that can be edited in a protected sheet.

To repeat it, see [verify](../../verify/README.md).
