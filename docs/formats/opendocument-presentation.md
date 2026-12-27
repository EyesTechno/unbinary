# OpenDocument presentation and drawing

For `.odp`, `.otp`, `.odg` and `.otg` files, from LibreOffice and others. From version 0.2.0.

```diff
 == Slide: Results of 2024
 - Sales by region
-  - North: 120
+  - North: 125
 [image.png 5f8a2c31]
+[notes] Say that the south is late.
```

## What it shows

- Each slide in the order of the presentation, with its title and if it is hidden. It has no numbers, so a new slide does not change the ones after it.
- Each page of a drawing, with its name if someone gave it one, and the text of its shapes and lines.
- One line for each paragraph, with `-` for lists, and one for each table row.
- Merged cells: `[2 columns]` before the text of a cell that takes the place of two, and `[merged above]` in the ones that are part of the cell above, as in [Word](word.md).
- Links in the text, the names of embedded files, and images with the start of their checksum, as in [text documents](opendocument-text.md).
- The footer, notes and comments of each slide.
- Formats that are not in a style with a name, in one section for each slide or page, after all the text (from version 0.3.0):

  ```diff
   == Formats of the slide: Results of 2024
  +Background: fill 000080
   "Sales by region": align center
  -"south" in "The south is late": bold
  +"south" in "The south is late": bold, color FF0000
  ```

  - Font, size, color, bold and the like, alignment, indents, spacing, and the fill of slides, shapes with text and cells.
  - What most of the text has, if there are 10 paragraphs or more of its kind, is said once in `== Formats`, with the size of the slides.
- `[slide number]`, `[date]` and `[time]` for the ones that LibreOffice fills in on its own. A text box with nothing else is left out.
- Title, author, keywords and the rest of the properties of the document, with the ones that its author added.
- The parts of the file that the lines do not show, such as pictures and macros, with their size and checksum. All the others together have two lines, `(text and formats)` and `(settings and properties)`, because one change in the text changes many of them, and saving the file changes some. If only a position changed, the first one is what you see.

## What it does not show

- Shapes without text, positions, lines, animations and transitions, and what the styles with a name and the master slides say. You only see that something changed, not where or how.
- In the formats, what LibreOffice writes on its own, such as the language, and the formats of notes and comments.
- Which text got another format, if that changes what most of the text of its kind has. Then the line `Most text` changes, and the lines of the rest of that kind too, also for text that nobody changed.
- Text of the master slides, of charts and of formulas, and the alternative text of images.
- What happens with a click on a shape, and the date that is the same in all the slides.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password: only the parts. `.fodp` and `.fodg` files are text already, so git compares them on its own.

The text is in the order of the file, which is from the back of the slide to the front. It can be different from the order on the screen.

LibreOffice writes `meta.xml`, `settings.xml` and the thumbnail again on every save, so their checksums change even if you only save the file.

## How it was checked

Compared line by line with odfpy 1.4.1, on the 363 presentations and 69 drawings in the tests of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172), [ODF Toolkit](https://github.com/tdf/odftoolkit/tree/9fb07960d9a841cdb7a440d9f02f3da315f800a6) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 415 |
| Different | 0 |
| Only odfpy could read it | 0 |
| Only unbinary could read it | 15 |
| Neither could | 2 |

- odfpy gives the elements of the file. The script decides on its own how to show them, with the same rules as for [text](opendocument-text.md).
- For the formats, the script reads the styles with lxml and works letter by letter. In half of the files they add 3 lines or fewer.
- Of the 15, 3 are empty files, 5 have a DOCTYPE in their manifest, which odfpy refuses, and the others lack a part or have another small fault. Those have not been compared.

To repeat it, see [verify](../../verify/README.md).
