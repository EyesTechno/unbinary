# Font

For `.ttf`, `.otf`, `.ttc`, `.otc`, `.woff` and `.woff2` files.

```diff
 == Font: Example Sans Bold
 Family: Example Sans
-Version: Version 1.004
+Version: Version 1.005
-Glyphs: 512
+Glyphs: 513
-Characters: 388
+Characters: 389
 U+0020 to U+007E
+U+20BF
```

## What it shows

- Names, version, license and the other texts of the font, also in other languages.
- The number of glyphs, the weight, the width, and the axes of variable fonts.
- The characters that it has, with one line for each group in a row.
- Every table with its size and checksum. If only the drawings change, `glyf` or `CFF` is what you see.
- Each font of a file with several.

WOFF and WOFF2 files are unpacked first, so the lines are the same as in the original font. WOFF2 stores some tables in a form of its own, and the line says so.

## What it does not show

- The drawings, the space between letters, and rules such as ligatures. You only see that a table changed, not how.
- Names in the old encodings of Macs, other than in English. Most fonts have them for Windows too.
- WOFF2 files with several fonts, and lists of characters of types that are very rare (2, 8, 10 and 14).
- PostScript fonts (`.pfb`) and `.eot` files.

## How it was checked

Compared line by line with fontTools 4.69.1 on 759 files: 420 `.ttf`, 116 `.otf`, 128 `.ttc`, 36 `.woff` and 59 `.woff2`, from macOS 27.2 and the programs of one computer.

| Result | Files |
| --- | --- |
| Equal | 758 |
| Only fontTools could read it | 1 |

The last one is `Apple Color Emoji.ttc`, which has 192 MB, more than the limit of unbinary.

To repeat it, see [verify](../../verify/README.md).
