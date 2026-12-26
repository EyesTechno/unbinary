import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { shorten } from "./checksum.js";
import { LIMITS, Unreadable } from "./limits.js";
import { isFilter, undoFilter } from "./png-filter.js";

// The kinds of color of a PNG: how many numbers a pixel has, and of how many bits they can be.
export const COLORS = {
  0: { name: "gray", channels: 1, depths: [1, 2, 4, 8, 16] },
  2: { name: "RGB", channels: 3, depths: [8, 16] },
  3: { name: "palette", channels: 1, depths: [1, 2, 4, 8] },
  4: { name: "gray with alpha", channels: 2, depths: [8, 16] },
  6: { name: "RGB with alpha", channels: 4, depths: [8, 16] },
};
const [GRAY, PALETTE, GRAY_ALPHA, RGB_ALPHA] = [0, 3, 4, 6];

// Where each of the seven parts of an interlaced image starts, and how far apart its pixels are.
const PASSES = [
  { left: 0, top: 0, stepX: 8, stepY: 8 },
  { left: 4, top: 0, stepX: 8, stepY: 8 },
  { left: 0, top: 4, stepX: 4, stepY: 8 },
  { left: 2, top: 0, stepX: 4, stepY: 4 },
  { left: 0, top: 2, stepX: 2, stepY: 4 },
  { left: 1, top: 0, stepX: 2, stepY: 2 },
  { left: 0, top: 1, stepX: 1, stepY: 2 },
];
const WHOLE = [{ left: 0, top: 0, stepX: 1, stepY: 1 }];

// The pixels as RGBA, so it is the same if a program only packs them in a better way.
export function pixelsChecksum(header, data, palette, transparent) {
  const { width, height, depth, color, interlaced } = header;
  const bits = COLORS[color].channels * depth;
  const passes = passesOf(header, bits);
  const size = passes.reduce((sum, { rows, length }) => sum + rows * (1 + length), 0);
  const pixelBytes = depth === 16 ? 8 : 4;
  // Only the rows of an interlaced image are not in order, and need all of it in memory.
  const canvasSize = interlaced ? width * height * pixelBytes : 0;
  if (size > LIMITS.unpackedBytes || canvasSize > LIMITS.unpackedBytes) throw tooLarge();
  const packed = inflate(data, size);
  if (packed.length < size) throw damaged();

  const expand = expander(header, palette, transparent);
  const canvas = Buffer.alloc(canvasSize);
  const hash = createHash("sha256");
  let at = 0;
  for (const pass of passes) {
    const { columns, rows, length } = pass;
    const line = Buffer.alloc(columns * pixelBytes);
    let previous = Buffer.alloc(length);
    for (let row = 0; row < rows; row++) {
      const current = packed.subarray(at + 1, at + 1 + length);
      if (!isFilter(packed[at])) throw damaged();
      undoFilter(packed[at], current, previous, Math.ceil(bits / 8));
      expand(current, line, columns);
      if (interlaced) place(line, canvas, pass, row, width, pixelBytes);
      else hash.update(line);
      previous = current;
      at += 1 + length;
    }
  }
  hash.update(canvas);
  return `sha256 ${shorten(hash.digest("hex"))}`;
}

// The parts of an image that have pixels, with the size of each row in bytes.
function passesOf({ width, height, interlaced }, bits) {
  const passes = (interlaced ? PASSES : WHOLE).map((pass) => {
    const columns = Math.ceil((width - pass.left) / pass.stepX);
    const rows = Math.ceil((height - pass.top) / pass.stepY);
    return { ...pass, columns, rows, length: Math.ceil((columns * bits) / 8) };
  });
  return passes.filter(({ columns, rows }) => columns > 0 && rows > 0);
}

function place(line, canvas, { left, top, stepX, stepY, columns }, row, width, pixelBytes) {
  for (let column = 0; column < columns; column++) {
    const target = ((top + row * stepY) * width + left + column * stepX) * pixelBytes;
    line.copy(canvas, target, column * pixelBytes, (column + 1) * pixelBytes);
  }
}

// Returns a function that writes a row as RGBA, with 8 bits each, or 16 if the file has them.
function expander({ color, depth }, palette, transparent) {
  if (depth === 16) return (row, out, columns) => expand16(row, out, columns, color, transparent);
  if (color === PALETTE) return paletteExpander(depth, palette, transparent);
  if (color === GRAY) return grayExpander(depth, transparent?.[1]);
  if (color === GRAY_ALPHA) return expandGrayAlpha;
  if (color === RGB_ALPHA) return (row, out) => row.copy(out);
  return colorExpander(transparent);
}

// Reads a number of a row, where several can share a byte.
function sampleOf(row, index, depth) {
  if (depth === 8) return row[index];
  const at = index * depth;
  return (row[at >> 3] >> (8 - depth - (at & 7))) & (2 ** depth - 1);
}

function paletteExpander(depth, palette, transparent) {
  if (!palette || palette.length % 3 !== 0) throw damaged();
  return (row, out, columns) => {
    for (let column = 0, at = 0; column < columns; column++, at += 4) {
      const index = sampleOf(row, column, depth);
      out[at] = palette[index * 3] ?? 0;
      out[at + 1] = palette[index * 3 + 1] ?? 0;
      out[at + 2] = palette[index * 3 + 2] ?? 0;
      out[at + 3] = transparent?.[index] ?? 255;
    }
  };
}

// `clear` is the gray that cannot be seen.
function grayExpander(depth, clear) {
  const top = 2 ** depth - 1;
  return (row, out, columns) => {
    for (let column = 0, at = 0; column < columns; column++, at += 4) {
      const value = sampleOf(row, column, depth);
      const gray = (value * 255) / top;
      out[at] = gray;
      out[at + 1] = gray;
      out[at + 2] = gray;
      out[at + 3] = value === clear ? 0 : 255;
    }
  };
}

function expandGrayAlpha(row, out, columns) {
  for (let column = 0, at = 0; column < columns; column++, at += 4) {
    const gray = row[column * 2];
    out[at] = gray;
    out[at + 1] = gray;
    out[at + 2] = gray;
    out[at + 3] = row[column * 2 + 1];
  }
}

function colorExpander(transparent) {
  // Each number has two bytes, also here.
  const [red, green, blue] = transparent?.length >= 6 ? [1, 3, 5].map((at) => transparent[at]) : [];
  return (row, out, columns) => {
    for (let from = 0, at = 0; from < columns * 3; from += 3, at += 4) {
      out[at] = row[from];
      out[at + 1] = row[from + 1];
      out[at + 2] = row[from + 2];
      out[at + 3] = out[at] === red && out[at + 1] === green && out[at + 2] === blue ? 0 : 255;
    }
  };
}

function expand16(row, out, columns, color, transparent) {
  const size = COLORS[color].channels * 2;
  // How far the green and the blue are from the red. A gray is the three of them.
  const step = color === GRAY || color === GRAY_ALPHA ? 0 : 2;
  const hasAlpha = color === GRAY_ALPHA || color === RGB_ALPHA;
  for (let column = 0; column < columns; column++) {
    const from = column * size;
    const at = column * 8;
    for (let part = 0; part < 3; part++) row.copy(out, at + part * 2, from + part * step, from + part * step + 2);
    if (hasAlpha) row.copy(out, at + 6, from + size - 2, from + size);
    else out.writeUInt16BE(transparent?.equals(row.subarray(from, from + size)) ? 0 : 0xffff, at + 6);
  }
}

export function inflate(packed, maxOutputLength = LIMITS.unpackedBytes) {
  try {
    return inflateSync(packed, { maxOutputLength });
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
    throw damaged();
  }
}

const tooLarge = () => new Unreadable("its content is too large once unpacked");
export const damaged = () => new Unreadable("the PNG is damaged");
