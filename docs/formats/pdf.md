# PDF

For `.pdf` files. From version 0.2.0.

```diff
 == Page
 Terms
-Payment is due in 30 days.
+Payment is due in 14 days.
 [link] https://example.com/terms
 [field Client.Name] Ana

 == Pages
-595.28 x 841.89, content 1760 bytes 131f2bebab5912b5
+595.28 x 841.89, content 1760 bytes 89459477ea7d0a16
```

## What it shows

- The text of each page, line by line, in the order of the file. Hebrew, Arabic and the like are in the order in which people read them, also if the file has them from left to right.
- After it, the images of the page with their size and checksum, its links, the fields of forms with their values, and the comments with their author.
- If a field is signed, and the name that the signature has. It does not check the signature.
- Bookmarks, and attached files with their size and checksum.
- Title, author, subject, keywords and other properties of the document, and what it asks people not to do, such as printing.
- The size of each page and the checksum of its instructions. There, a change in a drawing or a color is still visible.

## What it does not show

- Paragraphs, tables and columns. A PDF only says where each letter goes. If a word moves to the next line, both lines change, and `git diff --word-diff` helps.
- The right order, if the program that made the file wrote the text in another one.
- Text in scanned pages and other images. These only have the checksum of the image.
- Letters that the file does not explain. Some fonts have only shapes, and nothing says which letter each one is. They show as `�`, with a line that counts them. unbinary does not guess.
- That some text is hidden: it shows the text in hidden layers, outside the page and behind images like the rest. The text in masks and patterns does not show.
- Links to a place in the same file, and highlights without a comment. Some editors of Markdown put a link on each title, such as `af://n146`, that goes nowhere and has another number after a new title. These do not show either.
- Fonts, colors, drawings and the images inside stamps, and what scripts do.
- The value of password fields. It says only that there is one.
- The properties that change on every save: dates, and the program that made the file.
- Files that need a password to open. The ones that open without it, but do not let you print or copy, do show.

A space is where there is a gap between two letters, so a few can be missing or extra.

## How it was checked

Compared with `pdftotext` from Poppler 26.12.0 for the text, and with pikepdf 10.19.0 for the rest except the images, on the 1650 files up to 20 MB in the tests of [pdf.js](https://github.com/mozilla/pdf.js/tree/901028623eabe97a7bd611627200d4a3659de4aa), [pypdf](https://github.com/py-pdf/pypdf/tree/4b6ca7cbc4ff90ddd5280053afe364cba9db25d9), [pdfminer.six](https://github.com/pdfminer/pdfminer.six/tree/0bd92531dde2a51931503ddfacf26d8c529c0b63), [PDFBox](https://github.com/apache/pdfbox/tree/7cfbd1b7d79eb622f1e97e4f695068f32018c5ca), [LibreOffice](https://github.com/LibreOffice/core/tree/65046a9e87ae00dcb603f5cec3d496456166e172) and [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b). Most of them are there because a program had a problem with them:

| Result | Files |
| --- | --- |
| Equal | 1379 |
| Different | 189 |
| Only the others could read it | 1 |
| Only unbinary could read it | 30 |
| Neither could | 51 |

- It compares all the letters of each page in order, but not the spaces and lines, because each program decides on its own where they are. If a page has text from right to left, it compares the letters without their order. The text comes from a copy without comments, fields, hidden layers and the limits of the page, because `pdftotext` mixes the first two with the text and leaves out the rest.
- In 119 of the different ones, unbinary says that there are letters that the file does not explain, where `pdftotext` prints other letters or nothing.
- In 20 the text is the same. pikepdf rounds the size of the page in another way, or counts one more line end in damaged instructions.
- In 36 of the other 50, `pdftotext` has less text, because it leaves out some symbols or does not have the lists for Asian fonts. In 6, unbinary has less: text in masks and patterns, or damaged pages.
- The 1 that only the others could read does not start like a PDF. Of the 51, 45 need a password and the rest are damaged.
- The sizes of the images were compared with `pdfimages` in 526 of the files. All were equal except the ones inside stamps and other comments, in 13 files, and 2 files where `pdfimages` leaves some out.

To repeat it, see [verify](../../verify/README.md).
