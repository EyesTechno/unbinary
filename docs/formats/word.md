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
- Merged cells: `[2 columns]` before the text of a cell that takes the place of two, and `[merged above]` in the ones that are part of the cell above:

  ```diff
   | Support | Basic | 100 |
   | [merged above] | Full | 200 |
  -| [2 columns] Total | 300 |
  +| [2 columns] Total | 350 |
  ```

- Tracked changes: `{+inserted+}` and `[-deleted-]`, like `git diff --word-diff`. A deleted paragraph mark, which joins a paragraph with the next one, is `[-¶-]`, and a new one, which cuts a paragraph in two, is `{+¶+}`.
- What somebody chose in the check boxes and lists of forms: `☒`, `☐` or the text of the list.
- Equations in one line, such as `(a+b)/2`, `x^2`, `√(x)` and `x̂`.
- Links, with the place of the page where they go, also the ones that are a field.
- The names of images, charts, SmartArt and embedded files. They go without their number, which changes when there is a new one before, and with the start of their checksum, as in `[image.png 5f8a2c31]`. If a picture changes, this is what you see.
- The titles, labels, values, kinds and axes of charts, and the text of SmartArt as a list, under their name:

  ```diff
   [chart.xml]
     Sales by region
  -  2024 (bar): North = 120 | South = 80
  +  2024 (bar): North = 125 | South = 80
     [y axis] Euros, from 0 to 200
  ```

- Comments, footnotes, endnotes, headers and footers, each in its section. Notes and comments go in the order of their marks in the text, without their number, so a new one does not change the rest.
- Formats that are not in a style, such as a word in bold, in their own section, so the text stays easy to read (from version 0.3.0):

  ```diff
   == Formats
  -Page: A4, margins 2.54 cm, header 1.25 cm, footer 1.25 cm
  +Page: A4, margins top 2.54 cm, bottom 2.54 cm, left 3 cm, right 2.54 cm, header 1.25 cm, footer 1.25 cm
   Most text in Normal: align justify, font Arial
   "Terms": align center, 14 pt
  +"14 days" in "Payment is due in 14 days.": bold
   "Service" to "Price": cell fill D9D9D9
  ```

  - Only what is different from the style: font, size, color, bold and the like, alignment, indents, spacing, tabs, borders and fill. Also which style a paragraph or some words use, if it is not the usual one.
  - `"Service" to "Price"` is all the text from one paragraph to the other. In a style with 10 paragraphs or more, what most of its text has is said once.
  - One line for each size of page, with its margins, columns and borders.
- The styles that the document uses, one in each line, with the font, size, color, spacing, borders and the rest of what they set. What a style repeats from the one that it is based on does not show, because LibreOffice writes all of it when it saves a file of Word, and Word does not. It does show if the style of a table says something else:

  ```diff
  -Title (paragraph, based on Normal): font Arial, 20 pt, bold, color 2F5496 (theme accent1 shade BF)
  +Title (paragraph, based on Normal): font Arial, 24 pt, bold, color 2F5496 (theme accent1 shade BF)
  ```

- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- The parts of the file that the lines do not show, such as macros and fonts, with their size and checksum. All the others together have two lines, `(text and formats)` and `(settings and properties)`, because one change in the text changes many of them, and saving the file changes some. If there are charts, they have another line, `(charts)`, which also changes with their colors.

## What it does not show

- In the formats, what nobody would see or Word writes on its own: the language, spelling marks, how the text is cut in pieces, the font of a script that the text does not have, a format that is equal to the one of the style, spaces and commas, and the entries of a table of contents.
- Which text got another format, if that changes what most of the text of a style has. Then the line `Most text` changes, and the lines of the rest of that style too, also for text that nobody changed.
- The width, borders and vertical position of tables and cells, the format of the numbers of lists and of empty paragraphs, text effects such as glow, and the position of images. You only see that something changed, not where or how.
- The formats of comments, and of documents with more than 50 MB of text once unpacked or 200,000 lines of formats.
- What styles say about the menus of Word, and the styles that nothing in the document uses. Those are only shown in templates, `.dotx` and `.dotm`.
- The numbers of lists, and what fields do. You only see their last result.
- The numbers of pages, also in the table of contents: they say `[number]`, because one new paragraph can change all of them.
- The formats and shapes added to charts, the cells that their values come from, and the values of the newest kinds, such as waterfall charts. The values are the ones that the program saved for the chart, not the ones of the workbook inside.
- The author and date of tracked changes.
- The properties that change on every save: dates, the last user, and counts of words or versions. Nor the ones that LibreOffice adds to a file of Microsoft Office, such as `AppVersion`, if they have what Office writes there.
- Files with a password. Old `.doc` files have [their own page](word-old.md).

## How it was checked

Compared line by line with python-docx 1.2.0, on the 160 files of the [test collection](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data) of Apache POI and the 2317 of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 2378 |
| Different | 7 |
| Only python-docx could read it | 1 |
| Only unbinary could read it | 59 |
| Neither could | 32 |

- 2 of the different ones, both called `unicode-path.docx`, have an extra ZIP field that gives one part the name of another. Python follows it and unbinary does not.
- 3 have lists with more than 9 levels, which Word does not allow. unbinary shows them as level 9.
- The other 2 are damaged: one uses the same id for two parts, and the other has an attribute without its prefix.
- For the formats, the script works letter by letter with the values that python-docx gives, and follows the rules of the [specification](https://ecma-international.org/publications-and-standards/standards/ecma-376/) for styles. In half of the files they add 4 lines or fewer, and 15% more lines in all.
- In 508 pairs of versions of the same file, from the history of public repositories, the formats add 1.4% more lines to half of the diffs where the text changed, and none to 179 of the 368. In all they add 26%, most of it where a document was rewritten.
- 150 of these files were changed with python-docx in one thing: bold, font, size, color, alignment, indent or margin. All showed it, except where nothing changes on the page, such as bold in a heading that is already bold. Cutting the text in pieces and adding languages, spelling marks and editing marks showed nothing.
- python-docx has no functions for charts and SmartArt, so the script takes their text from the XML.
- `ExternalEntityInText.docx` has a DOCTYPE, which unbinary does not read for safety.
- Of the 59, some are templates and files with macros, which python-docx does not open, and most of the others lack a part. Those have not been compared.

To repeat it, see [verify](../../verify/README.md).
