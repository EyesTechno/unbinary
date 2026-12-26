# PNG

For `.png` and `.apng` files.

```diff
 == Image
 Size: 1200 x 630
-Color: RGB with alpha, 8 bits
+Color: palette, 8 bits
 Pixels: sha256 131f2bebab5912b5
-Text Software: Adobe ImageReady
+Palette: 212 colors, 636 bytes 89459477ea7d0a16
```

## What it shows

- The size, the type of color and the bits.
- A checksum of the pixels. It is the same if a program only packs the image in a better way or removes details, as here.
- Text, resolution, date, gamma, color profile, EXIF and XMP, each in its line.
- How many frames an animation has, and a checksum of those after the first image.
- Everything else with its size and checksum, also what is after the end of the image.

## What it does not show

- The picture, or how much it changed.
- The pixels of the files that Xcode changes for iOS, which are not normal PNG files. They have a checksum of the data as it is.
- The same picture with 8 and with 16 bits as equal.
- What the numbers of EXIF mean: `Orientation: 6` and not "rotated".

## How it was checked

Compared line by line with Pillow 13.0.0, and with pypng for the parts of the file and the images of 16 bits:

| Result | Files of macOS 27.2 and the applications of one computer | [PngSuite](http://www.schaik.com/pngsuite/) |
| --- | --- | --- |
| Equal | 2,994 | 160 |
| Different | 0 | 1 |
| Only unbinary could read it | 5 | 1 |
| Neither could | 1 | 14 |

- The first column is a random choice from 8,675 different files. 214 of them have 16 bits.
- `tbbn0g04.png` has a transparent gray of 4 bits, which Pillow does not find. pypng gives the same pixels as unbinary.
- Of the ones that only unbinary could read, 3 are JPEG files with another name, 2 take pypng more than a minute and in 1 it fails.
- The 14 are damaged on purpose. PngSuite has images of every type, also interlaced.

To repeat it, see [verify](../../verify/README.md).
