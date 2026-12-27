# PowerPoint 97 to 2003

For `.ppt` and `.pps` files. From version 0.7.0. Templates, `.pot`, are not turned on, because in most repositories those are text files with texts to translate.

```diff
 == Slide: Results of 2024
 Sales by region
-| North | 120 |
+| North | 125 |
 [picture]
+[notes] Say that the south is late.
```

## What it shows

The lines are like the ones of [`.pptx` files](powerpoint.md):

- Each slide in the order of the presentation, with its title and if it is hidden. It has no numbers, so a new slide does not change the ones after it.
- One line for each paragraph, with two spaces for each level, and one for each table row.
- Links, and `[picture]` where there is one.
- The notes and comments of each slide.
- `[slide number]`, `[date]`, `[header]` and `[footer]` for the ones that PowerPoint fills in on its own. A text box with nothing else is left out.
- Title, author, company, keywords and the rest of the properties of the document, with the ones that its author added.
- Its pictures, all of them in one part, `Pictures`, and embedded files with their size and checksum, and two lines for the rest: `(text and formats)` and `(settings and properties)`. If only a position or a color changed, the first one is what you see.

PowerPoint can leave the old version of a slide in the file after somebody changes it. unbinary only shows the last one.

## What it does not show

- Formats, positions, animations, and which picture is in each place. If only one of these changes, you only see that a part changed.
- Merged cells, charts, equations and embedded files.
- Text of the master slides.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password, and the ones of PowerPoint 95 and before.

## How it was checked

Compared with Apache POI 5.4.1 on the 254 `.ppt`, `.pot` and `.pps` files of the collections of Apache POI, Apache Tika and LibreOffice: the text of each slide in its order, its tables, notes and comments, its links, and the places of pictures.

| Result | Files |
| --- | --- |
| Equal | 175 |
| Different | 7 |
| Only Apache POI could read it | 3 |
| Only unbinary could read it | 7 |
| Neither could | 62 |

- Of the different ones, 2 are damaged. In the others there is one picture more or less, a paragraph deeper than the 8 levels that unbinary shows, an empty line in the notes, or the rows of a table in another order.
- The 3 that only POI could read are damaged on purpose.
- Of the 62, 6 have a password and 6 are from PowerPoint 95 or before. Most of the others are damaged on purpose.

To repeat it, see [verify](../../verify/README.md).
