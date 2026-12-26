# Excel

For `.xlsx`, `.xlsm`, `.xltx` and `.xltm` files.

```diff
 == Sheet: Budget
 A: Team | B: Cost | C: Since
-A: Infra | B: 500 | C: 2024-01-31
+A: Infra | B: 950 | C: 2024-01-31
-A: Total | B: =SUM(B2:B3) -> 1700
+A: Total | B: =SUM(B2:B3) -> 2150
```

## What it shows

- One line for each row, with the letter of each column. It has no row numbers, so a new row is one new line and not a change in all the ones below. Empty rows are counted.
- Formulas, with the last value that Excel saved after `->`.
- Dates and times instead of the numbers that Excel stores.
- Text in quotes if it looks like something else, such as `"12"`.
- Comments, names, and which sheets are hidden, charts or have macros of Excel 4.
- Every part of the file with its size and checksum. If only the colors change, `xl/styles.xml` is what you see.

## What it does not show

- Formats, column widths, merged cells, validation rules, charts and pivot tables. You only see that a part changed, not how.
- The code of macros.
- How Excel would show a number: it is `0.21`, not `21 %`.
- The new result of a formula, if the program that changed the file did not calculate it.
- Old `.xls` files, binary `.xlsb` files and files with a password.

## How it was checked

Compared line by line with openpyxl 3.1.5, on the 372 files of the [test collection](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data) of Apache POI, which includes damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 333 |
| Different | 8 |
| Only openpyxl could read it | 2 |
| Only unbinary could read it | 5 |
| Neither could | 24 |

- 4 of the different ones use the Strict variant, or a similar one, and openpyxl finds no sheets in them.
- In 2, openpyxl changes the spaces of shared formulas. unbinary keeps them.
- `60825.xlsx` has a sheet without content that openpyxl leaves out, and `bug60858.xlsx` a date before 1900, which unbinary shows as a number.
- The 2 that only openpyxl could read are a file from a test version of Excel 2007 and a damaged one.
- One of the equal ones takes openpyxl almost a minute, which is the limit of the script, so a slower computer can count it as one that only unbinary could read.
- openpyxl does not say which sheets have macros or keep all the names, so those come from the XML.

To repeat it, see [verify](../../verify/README.md).
