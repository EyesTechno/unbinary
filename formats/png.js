import { createHash } from "node:crypto";
import { crc32, inflateSync } from "node:zlib";
import { checksum, describeProfile, exifLines, xmpLines } from "../src/image.js";
import { LIMITS, Unreadable } from "../src/limits.js";

const SIGNATURE = "\x89PNG\r\n\x1a\n";
const XMP = "XML:com.adobe.xmp";
const COLORS = { 0: "gray", 2: "RGB", 3: "palette", 4: "gray with alpha", 6: "RGB with alpha" };
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const DEPTHS = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const INTENTS = ["perceptual", "relative colorimetric", "saturation", "absolute colorimetric"];
// Where each of the seven parts of an interlaced image starts, and how far apart its pixels are.
const PASSES = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

export default {
  id: "png",
  title: "PNG",
  extensions: ["png", "apng"],

  matches: ({ bytes }) => bytes.toString("latin1", 0, 8) === SIGNATURE,

  *lines({ bytes }) {
    const { chunks, end } = readChunks(bytes);
    const named = (type) => chunks.filter((chunk) => chunk.type === type).map(({ content }) => content);
    const header = readHeader(named("IHDR")[0]);
    const isApple = chunks[0].type === "CgBI";
    const data = Buffer.concat(named("IDAT"));

    yield "== Image";
    yield `Size: ${header.width} x ${header.height}`;
    yield `Color: ${COLORS[header.color]}, ${header.depth} bits${header.interlaced ? ", interlaced" : ""}`;
    if (isApple) yield `Pixels: in the variant of Apple for iOS, ${checksum(data)}`;
    else yield `Pixels: ${pixelsChecksum(header, data, named("PLTE")[0], named("tRNS")[0])}`;
    const frames = chunks.filter(({ type }) => type === "fcTL" || type === "fdAT");
    if (frames.length > 0) yield `Animation: ${checksum(Buffer.concat(frames.map(({ content }) => content)))}`;

    const sections = [];
    for (const { type, content } of chunks) {
      if (["IHDR", "IDAT", "IEND", "fcTL", "fdAT", "CgBI"].includes(type)) continue;
      if (type === "eXIf") sections.push(() => exifLines(content));
      else if (type === "iTXt" && content.toString("latin1", 0, XMP.length + 1) === `${XMP}\0`) {
        // Read one at a time below, because each one can be very large once unpacked.
        sections.push(() => xmpLines(Buffer.from(readText(type, content).text)));
      } else yield* describeChunk(type, content);
    }
    if (end < bytes.length) yield `After the image: ${checksum(bytes.subarray(end))}`;
    for (const readLines of sections) yield* readLines();
  },
};

function readChunks(bytes) {
  const chunks = [];
  let at = 8;
  while (at + 12 <= bytes.length) {
    const end = at + 12 + bytes.readUInt32BE(at);
    if (end > bytes.length || crc32(bytes.subarray(at + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) throw damaged();
    const type = bytes.toString("latin1", at + 4, at + 8);
    chunks.push({ type, content: bytes.subarray(at + 8, end - 4) });
    at = end;
    if (type === "IEND") return { chunks, end };
  }
  throw damaged();
}

function readHeader(content) {
  if (content?.length !== 13) throw damaged();
  const [depth, color, , , interlace] = content.subarray(8);
  const header = { width: content.readUInt32BE(0), height: content.readUInt32BE(4), depth, color, interlaced: interlace === 1 };
  if (!header.width || !header.height || !DEPTHS[color]?.includes(depth)) throw damaged();
  return header;
}

function* describeChunk(type, content) {
  const size = content.length;
  if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
    const { name, text } = readText(type, content);
    yield* `Text ${name}: ${text}`.split(/\r?\n/);
  } else if (type === "pHYs" && size === 9) {
    yield `Resolution: ${content.readUInt32BE(0)} x ${content.readUInt32BE(4)}${content[8] === 1 ? " per meter" : ""}`;
  } else if (type === "gAMA" && size === 4) yield `Gamma: ${content.readUInt32BE(0) / 100_000}`;
  else if (type === "sRGB" && size === 1) yield `sRGB: ${INTENTS[content[0]] ?? content[0]}`;
  else if (type === "tIME" && size === 7) {
    const [month, day, hour, minute, second] = [...content.subarray(2)].map((part) => String(part).padStart(2, "0"));
    yield `Changed: ${String(content.readUInt16BE(0)).padStart(4, "0")}-${month}-${day}T${hour}:${minute}:${second}Z`;
  } else if (type === "acTL" && size === 8) {
    yield `Frames: ${content.readUInt32BE(0)}, played ${content.readUInt32BE(4) || "forever"}${content.readUInt32BE(4) ? " times" : ""}`;
  } else if (type === "iCCP") {
    const [name, rest] = cut(content);
    yield `Color profile ${name}: ${describeProfile(inflate(rest.subarray(1)))}`;
  } else if (type === "PLTE") yield `Palette: ${size / 3} colors, ${checksum(content)}`;
  else yield `${type}: ${checksum(content)}`;
}

function readText(type, content) {
  const [name, rest] = cut(content);
  if (type === "tEXt") return { name, text: rest.toString("latin1") };
  if (type === "zTXt") return { name, text: inflate(rest.subarray(1)).toString("latin1") };
  const [language, afterLanguage] = cut(rest.subarray(2));
  const translated = afterLanguage.indexOf(0);
  if (translated === -1) throw damaged();
  const packed = afterLanguage.subarray(translated + 1);
  const text = (rest[0] === 1 ? inflate(packed) : packed).toString();
  return { name: name + (language ? ` (${language})` : ""), text };
}

// The text before the first zero, and what is after it.
function cut(content) {
  const at = content.indexOf(0);
  if (at === -1) throw damaged();
  return [content.toString("latin1", 0, at), content.subarray(at + 1)];
}

// The pixels as RGBA, so it is the same if a program only packs them in a better way.
function pixelsChecksum(header, data, palette, transparent) {
  const { width, height, depth, color, interlaced } = header;
  const bits = CHANNELS[color] * depth;
  const passes = (interlaced ? PASSES : [[0, 0, 1, 1]])
    .map(([left, top, stepX, stepY]) => ({
      left, top, stepX, stepY,
      columns: Math.ceil((width - left) / stepX),
      rows: Math.ceil((height - top) / stepY),
    }))
    .filter(({ columns, rows }) => columns > 0 && rows > 0);
  const size = passes.reduce((sum, { columns, rows }) => sum + rows * (1 + Math.ceil((columns * bits) / 8)), 0);
  const pixelBytes = depth === 16 ? 8 : 4;
  if (size > LIMITS.unpackedBytes || (interlaced && width * height * pixelBytes > LIMITS.unpackedBytes)) throw tooLarge();
  const packed = inflate(data, size);
  if (packed.length < size) throw damaged();

  const expand = expander(header, palette, transparent);
  const hash = createHash("sha256");
  const canvas = interlaced ? Buffer.alloc(width * height * pixelBytes) : undefined;
  let at = 0;
  for (const { left, top, stepX, stepY, columns, rows } of passes) {
    const length = Math.ceil((columns * bits) / 8);
    const line = Buffer.alloc(columns * pixelBytes);
    let previous = Buffer.alloc(length);
    for (let row = 0; row < rows; row++) {
      const current = packed.subarray(at + 1, at + 1 + length);
      unfilter(packed[at], current, previous, Math.ceil(bits / 8));
      expand(current, line, columns);
      if (!canvas) hash.update(line);
      else {
        for (let column = 0; column < columns; column++) {
          const target = ((top + row * stepY) * width + left + column * stepX) * pixelBytes;
          line.copy(canvas, target, column * pixelBytes, (column + 1) * pixelBytes);
        }
      }
      previous = current;
      at += 1 + length;
    }
  }
  if (canvas) hash.update(canvas);
  return `sha256 ${hash.digest("hex").slice(0, 16)}`;
}

// Each row is stored as its difference with the pixels on the left and above.
function unfilter(type, current, previous, step) {
  const { length } = current;
  if (type === 1) {
    for (let at = step; at < length; at++) current[at] += current[at - step];
  } else if (type === 2) {
    for (let at = 0; at < length; at++) current[at] += previous[at];
  } else if (type === 3) {
    for (let at = 0; at < length; at++) current[at] += ((at < step ? 0 : current[at - step]) + previous[at]) >> 1;
  } else if (type === 4) {
    for (let at = 0; at < length; at++) {
      const a = at < step ? 0 : current[at - step];
      const b = previous[at];
      const c = at < step ? 0 : previous[at - step];
      const [toA, toB, toC] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      current[at] += toA <= toB && toA <= toC ? a : toB <= toC ? b : c;
    }
  } else if (type !== 0) throw damaged();
}

// Returns a function that writes a row as RGBA, with 8 bits each, or 16 if the file has them.
function expander({ color, depth }, palette, transparent) {
  if (depth === 16) return (row, out, columns) => expand16(row, out, columns, color, transparent);
  const top = 2 ** depth - 1;
  const sample = (row, index) => (depth === 8 ? row[index] : (row[(index * depth) >> 3] >> (8 - depth - ((index * depth) & 7))) & top);

  if (color === 3) {
    if (!palette || palette.length % 3 !== 0) throw damaged();
    return (row, out, columns) => {
      for (let column = 0, at = 0; column < columns; column++, at += 4) {
        const index = sample(row, column);
        out[at] = palette[index * 3] ?? 0;
        out[at + 1] = palette[index * 3 + 1] ?? 0;
        out[at + 2] = palette[index * 3 + 2] ?? 0;
        out[at + 3] = transparent?.[index] ?? 255;
      }
    };
  }
  const clear = transparent && transparent.length >= 6 ? [1, 3, 5].map((at) => transparent[at]) : [transparent?.[1]];
  if (color === 0 || color === 4) {
    return (row, out, columns) => {
      for (let column = 0, at = 0; column < columns; column++, at += 4) {
        const value = sample(row, color === 0 ? column : column * 2);
        out[at] = out[at + 1] = out[at + 2] = (value * 255) / top;
        out[at + 3] = color === 4 ? row[column * 2 + 1] : value === clear[0] ? 0 : 255;
      }
    };
  }
  if (color === 6) return (row, out) => row.copy(out);
  return (row, out, columns) => {
    for (let from = 0, at = 0; from < columns * 3; from += 3, at += 4) {
      out[at] = row[from];
      out[at + 1] = row[from + 1];
      out[at + 2] = row[from + 2];
      out[at + 3] = out[at] === clear[0] && out[at + 1] === clear[1] && out[at + 2] === clear[2] ? 0 : 255;
    }
  };
}

function expand16(row, out, columns, color, transparent) {
  const size = CHANNELS[color] * 2;
  const isGray = color === 0 || color === 4;
  const hasAlpha = color === 4 || color === 6;
  for (let column = 0; column < columns; column++) {
    const from = column * size;
    const at = column * 8;
    for (let part = 0; part < 3; part++) row.copy(out, at + part * 2, from + (isGray ? 0 : part * 2), from + (isGray ? 2 : part * 2 + 2));
    if (hasAlpha) row.copy(out, at + 6, from + size - 2, from + size);
    else out.writeUInt16BE(transparent?.equals(row.subarray(from, from + size)) ? 0 : 0xffff, at + 6);
  }
}

function inflate(packed, maxOutputLength = LIMITS.unpackedBytes) {
  try {
    return inflateSync(packed, { maxOutputLength });
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") throw tooLarge();
    throw damaged();
  }
}

const tooLarge = () => new Unreadable("its content is too large once unpacked");
const damaged = () => new Unreadable("the PNG is damaged");
