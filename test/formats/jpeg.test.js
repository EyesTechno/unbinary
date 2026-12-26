import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { contentOf, convertBytes } from "../helpers.js";

const short = (bytes) => `${bytes.length} bytes ${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`;

function part(marker, ...contents) {
  const content = Buffer.concat(contents.map((item) => Buffer.from(item, "latin1")));
  return Buffer.concat([Buffer.from([0xff, marker, (content.length + 2) >> 8, (content.length + 2) & 0xff]), content]);
}
const START = Buffer.from([0xff, 0xd8]);
const END = Buffer.from([0xff, 0xd9]);
// 640 x 480, with three channels. The data has an 0xff, a divider and a comment that is not one.
const FRAME = part(0xc0, [8, 1, 0xe0, 2, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
const DATA = Buffer.concat([part(0xda, [1, 1, 0, 0, 63, 0]), Buffer.from([1, 0xff, 0, 0xfe, 0xff, 0xd0, 2])]);
const IMAGE = Buffer.concat([FRAME, DATA]);
const jpeg = (...parts) => Buffer.concat([START, ...parts, IMAGE, END]);
const BASIC = [
  "== Image",
  "Size: 640 x 480",
  "Color: 3 channels of 8 bits",
  "Compression: baseline",
  `Image data: ${short(IMAGE)}`,
];

// A list of EXIF, from [tag, type, count, value], where the value is a number or bytes to put after it.
function exif(lists, little = true) {
  const u16 = (value) => (little ? [value & 255, value >> 8] : [value >> 8, value & 255]);
  const u32 = (value) =>
    little ? [...u16(value & 0xffff), ...u16(value >>> 16)] : [...u16(value >>> 16), ...u16(value & 0xffff)];
  const bytes = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8)];
  for (const [index, { entries, next = 0 }] of lists.entries()) {
    assert.ok(index === 0 || entries);
    let extra = bytes.length + 2 + entries.length * 12 + 4;
    const after = [];
    bytes.push(...u16(entries.length));
    for (const [tag, type, count, value] of entries) {
      bytes.push(...u16(tag), ...u16(type), ...u32(count));
      if (typeof value === "number") bytes.push(...(type === 3 ? [...u16(value), 0, 0] : u32(value)));
      else {
        bytes.push(...u32(extra));
        after.push(...value);
        extra += value.length;
      }
    }
    bytes.push(...u32(next), ...after);
  }
  return Buffer.from(bytes);
}

test("shows the size and a checksum that only depends on the image", async (t) => {
  assert.deepEqual(await contentOf(t, jpeg()), BASIC);
  const jfif = part(0xe0, "JFIF\0", [1, 2, 1, 0, 72, 0, 72, 0, 0]);
  const other = part(0xed, "Photoshop 3.0\0", "8BIM");
  const file = Buffer.concat([jpeg(jfif, part(0xfe, "Hello\nthere\0"), other), Buffer.from("extra")]);
  assert.deepEqual(await contentOf(t, file), [
    ...BASIC,
    "JFIF 1.02: resolution 72 x 72 per inch",
    "Comment: Hello",
    "there",
    `APP13 Photoshop 3.0: ${short(other.subarray(4))}`,
    `After the image: ${short(Buffer.from("extra"))}`,
  ]);
});

test("reads EXIF in both orders", async (t) => {
  for (const little of [true, false]) {
    const fraction = little ? [1, 0, 0, 0, 125, 0, 0, 0] : [0, 0, 0, 1, 0, 0, 0, 125];
    const main = [
      [0x10f, 2, 6, Buffer.from("Canon\0")],
      [0x112, 3, 1, 6],
      [0x9999, 3, 1, 5],
      [0x8769, 4, 1, 68],
    ];
    const data = exif(
      [
        { entries: main },
        {
          entries: [
            [0x829a, 5, 1, fraction],
            [0x927c, 7, 70, Buffer.alloc(70)],
          ],
        },
      ],
      little,
    );
    assert.equal(data.readUInt8(little ? 68 : 69), 2);
    assert.deepEqual(await contentOf(t, jpeg(part(0xe1, "Exif\0\0", data))), [
      ...BASIC,
      "",
      "== EXIF",
      "Make: 'Canon'",
      "Orientation: 6",
      "Tag 0x9999: 5",
      "ExposureTime: 1/125",
      `MakerNote: ${short(Buffer.alloc(70))}`,
    ]);
  }
});

test("reads EXIF that is damaged or goes round in circles", async (t) => {
  const circle = exif([
    {
      entries: [
        [0x8769, 4, 1, 8],
        [0x10f, 2, 99, 4000],
      ],
      next: 8,
    },
  ]);
  const lines = await contentOf(t, jpeg(part(0xe1, "Exif\0\0", circle)));
  assert.deepEqual(lines.slice(BASIC.length + 2), ["Damaged list", "Make: damaged", "Thumbnail Damaged list"]);
  const short = await contentOf(t, jpeg(part(0xe1, "Exif\0\0", "II")));
  assert.match(short.at(-1), /^Damaged: 2 bytes /);
});

test("shows XMP and the name of the color profile", async (t) => {
  const xmp = part(0xe1, "http://ns.adobe.com/xap/1.0/\0", "<x:xmpmeta>\n  <a/> \n</x:xmpmeta>\n     \n    ");
  const profile = Buffer.concat([
    Buffer.alloc(128),
    Buffer.from("\0\0\0\x01desc\0\0\0\x90\0\0\0\x12desc\0\0\0\0\0\0\0\x05sRGB\0\0", "latin1"),
  ]);
  const [first, second] = [profile.subarray(0, 50), profile.subarray(50)];
  const icc = [part(0xe2, "ICC_PROFILE\0\x02\x02", second), part(0xe2, "ICC_PROFILE\0\x01\x02", first)];
  assert.deepEqual(await contentOf(t, jpeg(...icc, xmp)), [
    ...BASIC,
    `Color profile: 'sRGB', ${short(profile)}`,
    "",
    "== XMP",
    "<x:xmpmeta>",
    "  <a/>",
    "</x:xmpmeta>",
  ]);
});

test("reads what it can of one that is damaged", async (t) => {
  const cut = Buffer.concat([START, IMAGE]);
  assert.deepEqual(await contentOf(t, cut), [...BASIC, "The end of the image is missing"]);
  const broken = Buffer.concat([cut, Buffer.from([0xff, 0xc4, 0xff, 0xff, 1])]);
  assert.equal((await contentOf(t, broken)).at(-1), "The end of the image is missing");
  for (const bytes of [Buffer.concat([START, FRAME.subarray(0, 9)]), Buffer.concat([START, DATA, END])]) {
    assert.equal((await convertBytes(t, bytes)).problem, "the JPEG is damaged");
  }
});
