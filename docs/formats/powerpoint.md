# PowerPoint

For `.pptx`, `.pptm`, `.potx`, `.potm`, `.ppsx` and `.ppsm` files.

```diff
 == Slide: Results of 2024
 Sales by region
-| North | 120 |
+| North | 125 |
 [ppt/charts/chart1.xml]
+[notes] Say that the south is late.
```

## What it shows

- Each slide in the order of the presentation, with its title and if it is hidden. It has no numbers, so a new slide does not change the ones after it.
- One line for each paragraph, with two spaces for each level, and one for each table row.
- Links, and the names of images, charts, SmartArt, videos and embedded files.
- The titles, labels and values of charts, and the text of SmartArt as a list, under their name:

  ```diff
   [ppt/charts/chart1.xml]
     Sales by region
  -  2024 (bar): North = 120 | South = 80
  +  2024 (bar): North = 125 | South = 80
  ```

- The notes and comments of each slide, with the replies.
- `[slide number]` and `[date]` for the ones that PowerPoint fills in on its own. A text box with nothing else is left out.
- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- Every part of the file with its size and checksum. If only a color changes, the slide's own part is what you see.

## What it does not show

- Fonts, colors, positions, animations and transitions. You only see that a part changed, not how.
- The formats and shapes added to charts, and the values of the newest kinds, such as waterfall charts. The values are the ones that the program saved for the chart, not the ones of the workbook inside.
- Text of the master slides and layouts, the names of sections and the alternative text of images.
- If a comment is resolved, and what part of the slide it is about.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Old `.ppt` files and files with a password.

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
- The values of charts were also compared with the functions of python-pptx: the 164 series that it can read, in 62 files, are the same.

To repeat it, see [verify](../../verify/README.md).
