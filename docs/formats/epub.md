# EPUB

For `.epub` books, of versions 2 and 3.

```diff
 == Chapter (OPS/chapter_001.xhtml)
 # Loomings
-Call me Ismail. Some years ago, never mind how long precisely, having little money in my purse
+Call me Ishmael. Some years ago, never mind how long precisely, having little money in my purse
```

## What it shows

- Each chapter in the order of the book, with the name of its part. It says which ones are outside the main order.
- One line for each paragraph, with `#` for headings and `-` for lists, and one for each table row.
- Links, and the names of images, audio and video, with the alternative text of images.
- The table of contents, if it is a page of its own.
- The metadata, such as the title, the author and the identifier, in the order of the file.
- Every part of the file with its size and checksum. If only the styles change, their part is what you see.

## What it does not show

- Bold, italics, fonts, colors and the rest of the styles. You only see that a part changed, not how.
- The date of the last change and the program that wrote the file.
- The table of contents of version 2, which is in an `.ncx` file.
- The structure of formulas: only their text, or the alternative text if there is one.
- Versions of the same book other than the first, if the file has several.
- Books with DRM: only the metadata and the list of parts.

## How it was checked

Compared line by line with the XML inside, read with the standard library of Python, on 735 books. They are the ones in the tests of the W3C for [readers](https://github.com/w3c/epub-tests/tree/dbbe050e4c68311514fbd36bf513376598747e0b) and [EPUBCheck](https://github.com/w3c/epubcheck/tree/6000e8e2e9d2625af371bad953993772f0dd8860), the [samples](https://github.com/IDPF/epub3-samples/tree/7651e2002b631e6577fadf7e9e0692fa6efb8746) of the IDPF and 3 of [Apache Tika](https://github.com/apache/tika/tree/67c71c1e8724d951ff2190a8f5e9940fcb825a0b). Many are damaged on purpose, and most were folders that had to be packed first:

| Result | Files |
| --- | --- |
| Equal | 724 |
| Different | 3 |
| Only Python could read it | 0 |
| Only unbinary could read it | 3 |
| Neither could | 5 |

- 2 of the different ones have names of parts that are not UTF-8, which Python reads as another encoding. The other one has a name of an element that XML does not allow, and unbinary reads it.
- The script follows the same rules to show the text. To check that no text is lost, the letters of each chapter were also counted with the HTML parser of lxml: only one of those 3 files lacks any.

To repeat it, see [verify](../../verify/README.md).
