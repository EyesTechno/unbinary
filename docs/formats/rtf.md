# RTF

For `.rtf` files, from Word, LibreOffice, TextEdit and others.

```diff
 # Terms
 The contract starts on 1 May.
-Payment is due in 30 days.
+Payment is due in 14 days.[footnote: Not counting holidays.]
 | Service | Price |
```

RTF is text, so git compares it on its own, but among hundreds of codes such as `\insrsid1` that change on every save.

## What it shows

- One line for each paragraph, with `#` for headings and `-` for lists, and one for each table row, with `<br>` between the paragraphs of a cell.
- Tracked changes: `{+inserted+}` and `[-deleted-]`, like `git diff --word-diff`. A deleted paragraph mark, which joins a paragraph with the next one, is `[-¶-]`, and a new one, which cuts a paragraph in two, is `{+¶+}`.
- Links, footnotes, endnotes and comments in the place where they are, and text boxes after their paragraph.
- What somebody chose in the check boxes and lists of forms: `☒`, `☐` or the text of the list. LibreOffice does not save the check boxes in RTF, only that there is one, so those show nothing.
- The type, size and checksum of each image.
- Headers and footers, each in its section.
- Title, author, company, keywords and the rest of the properties of the document.

## What it does not show

- Fonts, colors, styles and the rest of the formats, except which paragraphs are headings. Only the checksum of the file changes.
- The numbers of pages: they say `[number]`, because one new paragraph can change all of them.
- The numbers of lists, and embedded files other than their picture.
- The structure of formulas: only their text.
- Symbols of fonts such as Wingdings, which show as the letter with the same number.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- The author and date of tracked changes and comments.

## How it was checked

Compared with `textutil`, which comes with macOS 27.2.1, on the 728 files in the tests of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b). It compares all the letters in order, but not the spaces, because `textutil` puts nothing between the cells of a table. More than half are damaged on purpose:

| Result | Files |
| --- | --- |
| Equal | 562 |
| Equal, but unbinary has more text | 110 |
| Different | 16 |
| Only textutil could read it | 39 |
| Only unbinary could read it | 1 |

- `textutil` leaves out footnotes, comments, text boxes, formulas and links that go somewhere else than their text.
- The 39 do not start with `{\rtf`, so they are not RTF. `textutil` shows them as they are.
- 8 of the different ones are damaged on purpose, and each program saves other parts of them.
- In 3, the file does not say its code page. unbinary uses the one of Windows, and `textutil` the one of the Mac.
- In 3, `textutil` shows data that is not text: the bytes of an image, others that the file says to skip, and the properties of a shape.
- The other 2 have a symbol of the font Symbol, and a paragraph that starts with a hyphen, which the script takes for a list.

To repeat it, see [verify](../../verify/README.md).
