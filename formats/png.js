import { crc32 } from "node:zlib";
import { checksum } from "../src/checksum.js";
import { describeProfile, exifLines, xmpLines } from "../src/image.js";
import { COLORS, damaged, inflate, pixelsChecksum } from "../src/png-pixels.js";

const SIGNATURE = "\x89PNG\r\n\x1a\n";
const XMP = "XML:com.adobe.xmp";
const INTENTS = ["perceptual", "relative colorimetric", "saturation", "absolute colorimetric"];
// The parts that are only about the pixels.
const PIXEL_PARTS = ["IHDR", "IDAT", "IEND", "fcTL", "fdAT", "CgBI"];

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
    yield `Color: ${COLORS[header.color].name}, ${header.depth} bits${header.interlaced ? ", interlaced" : ""}`;
    if (isApple) yield `Pixels: in the variant of Apple for iOS, ${checksum(data)}`;
    else yield `Pixels: ${pixelsChecksum(header, data, named("PLTE")[0], named("tRNS")[0])}`;
    const frames = chunks.filter(({ type }) => type === "fcTL" || type === "fdAT");
    if (frames.length > 0) yield `Animation: ${checksum(Buffer.concat(frames.map(({ content }) => content)))}`;

    const sections = [];
    for (const { type, content } of chunks) {
      if (PIXEL_PARTS.includes(type)) continue;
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
    if (end > bytes.length) throw damaged();
    if (crc32(bytes.subarray(at + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) throw damaged();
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
  const width = content.readUInt32BE(0);
  const height = content.readUInt32BE(4);
  if (!width || !height || !COLORS[color]?.depths.includes(depth)) throw damaged();
  return { width, height, depth, color, interlaced: interlace === 1 };
}

function* describeChunk(type, content) {
  if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
    const { name, text } = readText(type, content);
    yield* `Text ${name}: ${text}`.split(/\r?\n/);
  } else yield DESCRIBED[type]?.(content) ?? `${type}: ${checksum(content)}`;
}

// Undefined for the ones that do not have the right size.
const DESCRIBED = {
  pHYs: (content) => {
    if (content.length !== 9) return undefined;
    return `Resolution: ${content.readUInt32BE(0)} x ${content.readUInt32BE(4)}${content[8] === 1 ? " per meter" : ""}`;
  },
  gAMA: (content) => (content.length === 4 ? `Gamma: ${content.readUInt32BE(0) / 100_000}` : undefined),
  sRGB: (content) => (content.length === 1 ? `sRGB: ${INTENTS[content[0]] ?? content[0]}` : undefined),
  tIME: (content) => {
    if (content.length !== 7) return undefined;
    const year = String(content.readUInt16BE(0)).padStart(4, "0");
    const [month, day, hour, minute, second] = [...content.subarray(2)].map((part) => String(part).padStart(2, "0"));
    return `Changed: ${year}-${month}-${day}T${hour}:${minute}:${second}Z`;
  },
  acTL: (content) => {
    if (content.length !== 8) return undefined;
    const times = content.readUInt32BE(4);
    return `Frames: ${content.readUInt32BE(0)}, played ${times ? `${times} times` : "forever"}`;
  },
  iCCP: (content) => {
    const [name, rest] = cut(content);
    return `Color profile ${name}: ${describeProfile(inflate(rest.subarray(1)))}`;
  },
  PLTE: (content) => `Palette: ${content.length / 3} colors, ${checksum(content)}`,
};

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
