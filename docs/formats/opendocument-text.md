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
- Tracked changes: `{+inserted+}` and `[-deleted-]`, like `git diff --word-diff`.
- Footnotes, endnotes and comments in the place where they are, without their number, so a new one does not change the rest.
- Links to other places, and the names of images and embedded files.
- Headers and footers of each kind of page, in their own section.
- Title, author, keywords and the rest of the properties of the document, with the ones that its author added.
- Every part of the file with its size and checksum. If only the styles change, `styles.xml` is what you see.

## What it does not show

- Fonts, colors, sizes, margins and other formats. You only see that a part changed, not how.
- The numbers of lists, and fields such as page numbers beyond their last result.
- Text inside formulas and charts, forms, and the alternative text of images.
- The author and date of tracked changes, and changes of format.
- The properties that change on every save: dates, the last user, and counts of words or versions.
- Files with a password: only the list of parts. `.fodt` files are text already, so git compares them on its own.

LibreOffice writes `meta.xml`, `settings.xml` and the thumbnail again on every save, so their checksums change even if you only save the file.

## How it was checked

Compared line by line with odfpy 1.4.1, on the 2073 `.odt` and `.ott` files in the tests of [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172), [ODF Toolkit](https://github.com/tdf/odftoolkit/tree/9fb07960d9a841cdb7a440d9f02f3da315f800a6) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b), which include damaged files on purpose:

| Result | Files |
| --- | --- |
| Equal | 1990 |
| Different | 5 |
| Only odfpy could read it | 1 |
| Only unbinary could read it | 74 |
| Neither could | 3 |

- odfpy gives the elements of the file. The script decides on its own how to show them, following the [specification](https://docs.oasis-open.org/office/OpenDocument/v1.3/os/part3-schema/OpenDocument-v1.3-os-part3-schema.html) for spaces and tracked changes.
- 2 of the different ones have an extra ZIP field that gives one part the name of another. Python follows it and unbinary does not. Another has a character that the script uses for its own marks. In the other 2, `meta.xml` has text after its end or a prefix without a declaration. unbinary leaves out the text and accepts the prefix.
- The one that only odfpy could read has a `content.xml` that is cut in half.
- Of the 74, 34 have a DOCTYPE in their manifest, which odfpy refuses, and most of the others lack a part or have another small fault. Those have not been compared.

To repeat it, see [verify](../../verify/README.md).
