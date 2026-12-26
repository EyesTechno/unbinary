# JPEG

For `.jpg` and `.jpeg` files.

```diff
 == Image
 Size: 4032 x 3024
 Color: 3 channels of 8 bits
 Compression: baseline
 Image data: 2310442 bytes 131f2bebab5912b5

 == EXIF
 Make: 'Apple'
-GPSLatitude: 40, 24, 5931/100
-GPSLongitude: 3, 42, 911/100
```

## What it shows

- The size, the channels and the type of compression.
- A checksum of only the image data. If it is the same, the picture did not change, only what the file says about it.
- EXIF, with one line for each tag and the names of the standard. The values are the ones in the file: `1/125` and not `0.008`.
- XMP as it is, comments, and the name of the color profile.
- Everything else, such as thumbnails and the notes of the camera, with its size and checksum. Also what some phones add after the image.

## What it does not show

- The picture, or how much it changed. A picture saved again has other data, even if it looks the same.
- What the numbers of EXIF mean: `Orientation: 6` and not "rotated".
- The notes of each camera maker, IPTC and the other blocks of Photoshop.

## How it was checked

Compared line by line with Pillow and exifread:

| Result | Files of macOS 27.2 and the applications of one computer | [exif-samples](https://github.com/ianare/exif-samples/tree/5332a9cf0220e9c6c93f88a187daa90808051e10) |
| --- | --- | --- |
| Equal | 2,285 | 88 |
| Different | 3 | 3 |
| Neither could, because they are not JPEG | 141 | 0 |

- 2 of the different ones have a comment after the image data, which Pillow counts as part of the image.
- In the others, the EXIF has tags in the wrong place, damaged or without a name in the list of unbinary, which shows their number.
- After removing the EXIF of the 91 files of exif-samples with piexif, the checksum of the image data was the same in all of them.

To repeat it, see [verify](../../verify/README.md).
