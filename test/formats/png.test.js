import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { crc32, deflateSync } from "node:zlib";
import format from "../../formats/png.js";
import { contentOf, convertBytes } from "../helpers.js";

const hash = (bytes) => createHash("sha256").update(Buffer.from(bytes)).digest("hex").slice(0, 16);
const short = (bytes) => `${bytes.length} bytes ${hash(bytes)}`;
const SIGNATURE = Buffer.from("\x89PNG\r\n\x1a\n", "latin1");

function chunk(type, ...contents) {
  const body = Buffer.concat([Buffer.from(type), ...contents.map((item) => Buffer.from(item, "latin1"))]);
  const [size, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(body.length - 4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, crc]);
}

// `data` is what goes compressed: for each row, the type of filter and then its bytes.
function png([width, height, depth, color, interlaced = 0], data, ...others) {
  const header = chunk("IHDR", [0, 0, 0, width, 0, 0, 0, height, depth, color, 0, 0, interlaced]);
  return Buffer.concat([SIGNATURE, header, ...others, chunk("IDAT", deflateSync(Buffer.from(data))), chunk("IEND")]);
}

const pixelsOf = async (t, bytes) => (await contentOf(t, bytes)).find((line) => line.startsWith("Pixels: ")).slice(8);
const same = (pixels) => `sha256 ${hash(pixels.flat(2))}`;

test("undoes every type of filter", async (t) => {
  // The same row of three gray pixels with alpha, stored in five ways.
  const row = [10, 255, 20, 250, 5, 245];
  const data = [
    [0, 10, 255, 20, 250, 5, 245],
    [1, 10, 255, 10, 251, 241, 251],
    [2, 0, 0, 0, 0, 0, 0],
    // 10 - 10 / 2, 255 - 255 / 2, 20 - (10 + 20) / 2, 250 - (255 + 250) / 2, 5 - (20 + 5) / 2 and 245 - (250 + 245) /
    // 2.
    [3, 5, 128, 5, 254, 249, 254],
    [4, 0, 0, 0, 0, 0, 0],
  ];
  const pixels = [0, 2, 4].map((at) => [row[at], row[at], row[at], row[at + 1]]);
  assert.equal(await pixelsOf(t, png([3, 5, 8, 4], data.flat())), same(Array(5).fill(pixels)));
});

test("gives the same checksum however the pixels are packed", async (t) => {
  const [black, white] = [
    [0, 0, 0, 255],
    [255, 255, 255, 255],
  ];
  const expected = same([
    [black, white, white],
    [white, black, white],
  ]);
  const palette = chunk("PLTE", [255, 255, 255, 0, 0, 0]);
  assert.equal(await pixelsOf(t, png([3, 2, 1, 0], [0, 0b01100000, 0, 0b10100000])), expected);
  assert.equal(await pixelsOf(t, png([3, 2, 4, 0], [0, 0x0f, 0xf0, 0, 0xf0, 0xf0])), expected);
  assert.equal(await pixelsOf(t, png([3, 2, 2, 3], [0, 0b01000000, 0, 0b00010000], palette)), expected);
  assert.equal(
    await pixelsOf(t, png([3, 2, 8, 2], [0, 0, 0, 0, ...Array(6).fill(255), 0, 255, 255, 255, 0, 0, 0, 255, 255, 255])),
    expected,
  );
  // In parts: (0, 0), then (2, 0), then (1, 0) and at last the second row.
  assert.equal(await pixelsOf(t, png([3, 2, 8, 0, 1], [0, 0, 0, 255, 0, 255, 0, 255, 0, 255])), expected);
});

test("reads transparent colors and 16 bits", async (t) => {
  const palette = [chunk("PLTE", [1, 2, 3, 4, 5, 6]), chunk("tRNS", [7])];
  assert.equal(await pixelsOf(t, png([2, 1, 8, 3], [0, 0, 1], ...palette)), same([1, 2, 3, 7, 4, 5, 6, 255]));
  assert.equal(
    await pixelsOf(t, png([2, 1, 8, 2], [0, 1, 2, 3, 1, 2, 4], chunk("tRNS", [0, 1, 0, 2, 0, 3]))),
    same([1, 2, 3, 0, 1, 2, 4, 255]),
  );
  assert.equal(
    await pixelsOf(t, png([2, 1, 4, 0], [0, 0x3f], chunk("tRNS", [0, 3]))),
    same([51, 51, 51, 0, 255, 255, 255, 255]),
  );
  assert.equal(
    await pixelsOf(t, png([2, 1, 16, 0], [0, 1, 2, 3, 4], chunk("tRNS", [3, 4]))),
    same([1, 2, 1, 2, 1, 2, 255, 255, 3, 4, 3, 4, 3, 4, 0, 0]),
  );
});

test("shows the details, each in its line", async (t) => {
  const packed = deflateSync(Buffer.from("two\nlines"));
  const file = png(
    [1, 1, 8, 6],
    [0, 1, 2, 3, 4],
    chunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]),
    chunk("gAMA", [0, 0, 177, 143]),
    chunk("sRGB", [1]),
    chunk("tIME", [7, 232, 2, 29, 23, 5, 0]),
    chunk("tEXt", "Software\0caf\xe9"),
    chunk("zTXt", "Comment\0\0", packed),
    chunk("iTXt", "Title\0\x01\0es\0T\xc3\xadtulo\0", deflateSync(Buffer.from("ñ"))),
    chunk("iTXt", "XML:com.adobe.xmp\0\0\0\0\0", "<x/>\n   "),
    chunk("eXIf", "II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0"),
    chunk("prVt", "abc"),
  );
  assert.deepEqual(await contentOf(t, Buffer.concat([file, Buffer.from("extra")])), [
    "== Image",
    "Size: 1 x 1",
    "Color: RGB with alpha, 8 bits",
    `Pixels: ${same([1, 2, 3, 4])}`,
    "Resolution: 2835 x 2835 per meter",
    "Gamma: 0.45455",
    "sRGB: relative colorimetric",
    "Changed: 2024-02-29T23:05:00Z",
    "Text Software: café",
    "Text Comment: two",
    "lines",
    "Text Title (es): ñ",
    `prVt: ${short("abc")}`,
    `After the image: ${short("extra")}`,
    "",
    "== XMP",
    "<x/>",
    "",
    "== EXIF",
    "Orientation: 6",
  ]);
});

test("says when one is damaged or too large", async (t) => {
  const file = png([1, 1, 8, 0], [0, 1]);
  const wrong = Buffer.from(file);
  wrong[20]++;
  for (const bytes of [
    wrong,
    file.subarray(0, -5),
    png([2, 1, 8, 0], [0, 1]),
    png([1, 1, 3, 0], [0, 1]),
    png([1, 1, 8, 0], [5, 1]),
  ]) {
    assert.equal((await convertBytes(t, bytes)).problem, "the PNG is damaged");
  }
  const text = chunk("zTXt", "a\0\0", deflateSync(Buffer.alloc(10_000)));
  for (const bytes of [png([200, 200, 8, 0], [0]), png([1, 1, 8, 0], [0, 1], text)]) {
    assert.match((await convertBytes(t, bytes, { unpackedBytes: 5000 })).problem, /too large once unpacked/);
  }
});

test("does not keep all the long texts in memory at once", () => {
  const size = 10_000_000;
  const text = deflateSync(Buffer.alloc(size, " ")).toString("latin1");
  const texts = Array(20).fill(chunk("iTXt", "XML:com.adobe.xmp\0\x01\0\0\0", text));
  const before = process.memoryUsage().arrayBuffers;
  for (const line of format.lines({ bytes: png([1, 1, 8, 0], [0, 1], ...texts) })) if (line === "== XMP") break;
  assert.ok(process.memoryUsage().arrayBuffers - before < 8 * size);
});
