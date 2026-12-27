# OpenDocument text

For `.odt` and `.ott` files, from LibreOffice and others.

```diff
 # Terms
-Payment is due in 30 days.
+Payment is due in 14 days.[footnote: Not counting holidays.]
 | Service | Price |
 | Support | {+200+} |
```

## What it shows

- One line for each paragraph, with `#` for headings and `-` for lists.
- One line for each table row, with `<br>` between the paragraphs of a cell.
- Merged cells: `[2 columns]` before the text of a cell that takes the place of two, and `[merged above]` in the ones that are part of the cell above, as in [Word](word.md).
- Tracked changes: `{+inserted+}` and `[-deleted-]`, like `git diff --word-diff`. A deleted paragraph mark, which joins a paragraph with the next one, is `[-¶-]`, and a new one, which cuts a paragraph in two, is `{+¶+}`.
- Hidden sections, with `[hidden]` before each of their lines: `[hidden] Internal notes`. If a section is only hidden with a condition, what counts is its last result.
- Footnotes, endnotes and comments in the place where they are, without their number, so a new one does not change the rest.
- What somebody chose in the check boxes and lists of forms that come from Word: `☒`, `☐` or the text of the list.
- Links to other places, and the names of embedded files.
- Images with the start of their checksum, as in `[image.png 5f8a2c31]`. If a picture changes, this is what you see. The name in the file does not show, because the program chooses it and another version can change it.
- Headers and footers of each kind of page, in their own section.
- Formats that are not in a style with a name, such as a word in bold, in their own section, so the text stays easy to read (from version 0.3.0):

  ```diff
   == Formats
  -Page: A4, margins 2 cm
  +Page: A4, margins top 2 cm, bottom 2 cm, left 3 cm, right 2 cm
   "Terms": align center, 14 pt
  +"14 days" in "Payment is due in 14 days.": bold
   "Service" to "Price": cell fill D9D9D9
  ```

  - Only what is different from the style: font, size, color, bold and the like, alignment, indents, spacing, tabs, borders, breaks and fill. Also which style a paragraph or some words use, if it is not the usual one.
  - `"Service" to "Price"` is all the text from one paragraph to the other. In a style with 10 paragraphs or more, what most of its text has is said once.
  - One line for each kind of page that the text uses, with its size, margins, columns and borders.
- Title, author, keywords and the rest of the properties of the document, with the ones that its author added.
- The parts of the file that the lines do not show, such as pictures and macros, with their size and checksum. All the others together have two lines, `(text and formats)` and `(settings and properties)`, because one change in the text changes many of them, and saving the file changes some. If only a style changed, the first one is what you see.

## What it does not show

- What the styles with a name say. You only see that something changed, not where or how.
- In the formats, what nobody would see or LibreOffice writes on its own: the language, the marks of each time that it was edited, how the text is cut in pieces, a format that is equal to the one of the style, spaces and commas, and the entries of a table of contents.
- Which text got another format, if that changes what most of the text of a style has. Then the line `Most text` changes, and the lines of the rest of that style too, also for text that nobody changed.
- The width, borders and position of tables and images, the format of lists, and the height of headers.
- The formats of documents with more than 50 MB of text once unpacked, or with more than 200,000 lines of formats.
- The numbers of lists, and what fields do. You only see their last result.
- The numbers of pages, also in the table of contents: they say `[number]`, because one new paragraph can change all of them.
- Text inside formulas and charts, other forms, and the alternative text of images.
- The author and date of tracked changes, and changes of format.
- The properties that change on every save: dates, the last user, and counts of words or versions. Nor the ones that LibreOffice adds to a file of Microsoft Office, such as `AppVersion`, if they have what Office writes there.
- Files with a password: only the parts. `.fodt` files are text already, so git compares them on its own.

LibreOffice writes `meta.xml`, `settings.xml` and the thumbnail again on every save, so their checksums change even if you only save the file.

## How it was checked

Compared line by line with odfpy 1.4.1, on the 2073 `.odt` and `.ott` files in the tests of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172), [ODF Toolkit](https://github.com/tdf/odftoolkit/tree/9fb07960d9a841cdb7a440d9f02f3da315f800a6) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 1990 |
| Different | 5 |
| Only odfpy could read it | 0 |
| Only unbinary could read it | 74 |
| Neither could | 4 |

- odfpy gives the elements of the file. The script decides on its own how to show them, following the [specification](https://docs.oasis-open.org/office/OpenDocument/v1.3/os/part3-schema/OpenDocument-v1.3-os-part3-schema.html) for spaces and tracked changes.
- 2 of the different ones have an extra ZIP field that gives one part the name of another. Python follows it and unbinary does not. Another has a character that the script uses for its own marks. In the other 2, `meta.xml` has text after its end or a prefix without a declaration. unbinary leaves out the text and accepts the prefix.
- For the formats, the script reads the styles with lxml, because odfpy gives another name to some, and works letter by letter. In half of the files they add 3 lines or fewer. In a few long documents where almost every word has a style with a name, such as the specification of OpenDocument, they add as many lines as the text has.
- 150 of these files were changed in one thing: bold, font, size, color, alignment or indent. All showed it, except where the text already had that format. Adding languages and the marks of LibreOffice, and cutting the text in pieces, showed nothing.
- Of the 74, 34 have a DOCTYPE in their manifest, which odfpy refuses, and most of the others lack a part or have another small fault. Those have not been compared.

To repeat it, see [verify](../../verify/README.md).
