# PowerPoint

For `.pptx`, `.pptm`, `.potx`, `.potm`, `.ppsx` and `.ppsm` files.

```diff
 == Slide: Results of 2024
 Sales by region
-| North | 120 |
+| North | 125 |
 [chart.xml]
+[notes] Say that the south is late.
```

## What it shows

- Each slide in the order of the presentation, with its title and if it is hidden. It has no numbers, so a new slide does not change the ones after it.
- One line for each paragraph, with two spaces for each level, and one for each table row.
- Merged cells: `[2 columns]` before the text of a cell that takes the place of two, and `[merged above]` in the ones that are part of the cell above, as in [Word](word.md).
- Equations in one line, such as `(a+b)/2`, `x^2`, `√(x)` and `x̂`.
- Links, and the names of images, charts, SmartArt, videos and embedded files. They go without their number, which changes when there is a new one before, and with the start of their checksum, as in `[image.png 5f8a2c31]`. If a picture changes, this is what you see.
- The titles, labels, values, kinds and axes of charts, and the text of SmartArt as a list, under their name:

  ```diff
   [chart.xml]
     Sales by region
  -  2024 (bar): North = 120 | South = 80
  +  2024 (bar): North = 125 | South = 80
     [y axis] Euros, from 0 to 200
  ```

- The notes and comments of each slide, with the replies.
- Formats that do not come from the layout, the master or the theme, in one section for each slide, after all the text (from version 0.3.0):

  ```diff
   == Formats of the slide: Results of 2024
  +Background: fill 000080
   "Sales by region": align center
  -"south" in "The south is late": bold
  +"south" in "The south is late": bold, color FF0000
  ```

  - Font, size, color, bold and the like, alignment, bullets, indents, spacing, and the fill of slides, shapes with text and cells.
  - What most of the text has, in presentations with 10 paragraphs or more of its kind, is said once in `== Formats`, with the size of the slides.
- `[slide number]` and `[date]` for the ones that PowerPoint fills in on its own. A text box with nothing else is left out.
- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- The parts of the file that the lines do not show, such as macros and the pictures of the layouts, with their size and checksum. All the others together have two lines, `(text and formats)` and `(settings and properties)`, because one change in the text changes many of them, and saving the file changes some. If only the position of a shape changes, the first one is what you see. If there are charts, they have another line, `(charts)`, which also changes with their colors.

## What it does not show

- Positions, sizes and lines of shapes, animations and transitions. You only see that something changed, not where or how.
- In the formats, what PowerPoint writes on its own: the language, spelling marks, how the text is cut in pieces, the smaller size of text that does not fit, and a format that is equal to the one of the layout.
- Which text got another format, if that changes what most of the text of its kind has. Then the line `Most text` changes, and the lines of the rest of that kind too, also for text that nobody changed.
- The formats of notes and comments, of the master slides and layouts, and of presentations with more than 50 MB of slides once unpacked or 200,000 lines of formats. What the style of a table says is not known, so the formats of its text are always shown.
- The formats and shapes added to charts, the cells that their values come from, and the values of the newest kinds, such as waterfall charts. The values are the ones that the program saved for the chart, not the ones of the workbook inside.
- Text of the master slides and layouts, the names of sections and the alternative text of images.
- If a comment is resolved, and what part of the slide it is about.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password. Old `.ppt` files have [their own page](powerpoint-old.md).

The text is in the order of the file, which is from the back of the slide to the front. It can be different from the order on the screen.

## How it was checked

Compared line by line with python-pptx 1.0.2, on the 103 files of the [test collection](https://github.com/apache/poi/tree/d3668ff1208993a6d56305b6a089b415532372f5/test-data) of Apache POI and the 638 of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b). They include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 718 |
| Different | 0 |
| Only python-pptx could read it | 0 |
| Only unbinary could read it | 8 |
| Neither could | 15 |

- The 8 are templates, files of the Strict variant and files with small faults, which python-pptx does not open. Those have not been compared.
- python-pptx has no function for comments or for content with two versions, so the script takes those from the XML. The same goes for the text of charts and SmartArt.
- For the formats, the script works letter by letter with python-pptx and follows the rules of the [specification](https://ecma-international.org/publications-and-standards/standards/ecma-376/) for layouts and masters. In half of the files they add 3 lines or fewer, and 14% more lines in all.
- In 54 pairs of versions of the same file, from the history of public repositories, where the text changed, the formats add nothing to 32 of the diffs. In all they add 36% more lines, most of it where slides were rewritten.
- 150 of these files were changed with python-pptx in one thing: bold, font, size, color or alignment. All showed it, except where nothing changes on the slide, such as bold in a title that is already bold. Cutting the text in pieces and adding languages and spelling marks showed nothing.
- The values of charts were also compared with the functions of python-pptx: the 164 series that it can read, in 62 files, are the same.

To repeat it, see [verify](../../verify/README.md).
