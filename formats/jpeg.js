import { checksum } from "../src/checksum.js";
import { describeProfile, exifLines, xmpLines } from "../src/image.js";
import { Unreadable } from "../src/limits.js";

const COMMENT = 0xfe;
const JFIF = "JFIF\0";
const EXIF = "Exif\0\0";
const XMP = "http://ns.adobe.com/xap/1.0/\0";
const PROFILE = "ICC_PROFILE\0";
const KINDS = { 0xc0: "baseline", 0xc1: "extended", 0xc2: "progressive", 0xc3: "lossless" };
const UNITS = ["", " per inch", " per cm"];

export default {
  id: "jpeg",
  title: "JPEG",
  extensions: ["jpg", "jpeg"],

  matches: ({ bytes }) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,

  *lines({ bytes }) {
    const { parts, end } = split(bytes);
    // Everything that is needed to draw the image, and nothing else.
    const drawing = parts.filter(({ marker }) => marker !== COMMENT && !isApplication(marker));
    const frame = drawing.find(({ marker }) => isFrame(marker));
    if (!frame || frame.content.length < 6) throw damaged();
    const { details, sections, profile } = readDetails(parts);

    const { marker, content } = frame;
    yield "== Image";
    yield `Size: ${content.readUInt16BE(3)} x ${content.readUInt16BE(1)}`;
    yield `Color: ${content[5]} ${content[5] === 1 ? "channel" : "channels"} of ${content[0]} bits`;
    yield `Compression: ${KINDS[marker] ?? `type ${marker - 0xc0}`}`;
    yield `Image data: ${checksum(Buffer.concat(drawing.map(({ raw }) => raw)))}`;
    if (profile) yield `Color profile: ${describeProfile(profile)}`;
    yield* details;
    if (end === undefined) yield "The end of the image is missing";
    else if (end < bytes.length) yield `After the image: ${checksum(bytes.subarray(end))}`;
    for (const lines of sections) yield* lines;
  },
};

const isApplication = (marker) => marker >= 0xe0 && marker <= 0xef;
const isFrame = (marker) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

// The parts for programs that are known: how each one starts, and where what it says goes.
const APPLICATIONS = [
  { marker: 0xe0, start: JFIF, least: 14, add: ({ details }, content) => details.push(...describeJfif(content)) },
  {
    marker: 0xe1,
    start: EXIF,
    add: ({ sections }, content) => sections.push(exifLines(content.subarray(EXIF.length))),
  },
  { marker: 0xe1, start: XMP, add: ({ sections }, content) => sections.push(xmpLines(content.subarray(XMP.length))) },
  {
    marker: 0xe2,
    start: PROFILE,
    add: ({ profiles }, content) => profiles.push(content.subarray(PROFILE.length)),
  },
];

// What programs add to the image: its comments, the sections of EXIF and XMP, and its color profile.
function readDetails(parts) {
  const found = { details: [], sections: [], profiles: [] };
  for (const { marker, content } of parts) {
    if (marker === COMMENT) found.details.push(...`Comment: ${content.toString().replace(/\0+$/, "")}`.split(/\r?\n/));
    else if (isApplication(marker)) addApplication(found, marker, content);
  }
  const { details, sections, profiles } = found;
  // A large profile is in several parts, each one with its number.
  profiles.sort(([a], [b]) => a - b);
  const profile = profiles.length > 0 ? Buffer.concat(profiles.map((part) => part.subarray(2))) : undefined;
  return { details, sections, profile };
}

function addApplication(found, marker, content) {
  const starts = (text) => content.toString("latin1", 0, text.length) === text;
  const known = APPLICATIONS.find(
    (kind) => kind.marker === marker && starts(kind.start) && content.length >= (kind.least ?? 0),
  );
  if (known) return known.add(found, content);
  const [name] = /^[\x20-\x7e]*/.exec(content.toString("latin1", 0, 40));
  return found.details.push(`APP${marker - 0xe0}${name ? ` ${name}` : ""}: ${checksum(content)}`);
}

function* describeJfif(content) {
  const [major, minor, unit] = content.subarray(5);
  const density = `${content.readUInt16BE(8)} x ${content.readUInt16BE(10)}`;
  const kind = unit === 0 ? "aspect" : "resolution";
  yield `JFIF ${major}.${String(minor).padStart(2, "0")}: ${kind} ${density}${UNITS[unit] ?? ""}`;
  if (content.length > 14) yield `JFIF thumbnail: ${checksum(content.subarray(14))}`;
}

// The parts of the file, each with its marker. The data of the image goes with the part before it.
function split(bytes) {
  const parts = [];
  let at = 2;
  let hasData = false;
  // Programs show what they can of an image with damaged data, so here the rest of the file is data.
  const stop = () => {
    if (!hasData) throw damaged();
    parts.push({ marker: 0xda, content: Buffer.alloc(0), raw: bytes.subarray(at) });
    return { parts };
  };
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return stop();
    const marker = bytes[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) return { parts, end: at + 2 };
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    if (marker < 0xc0 || at + 4 > bytes.length) return stop();
    const contentEnd = at + 2 + bytes.readUInt16BE(at + 2);
    if (contentEnd < at + 4 || contentEnd > bytes.length) return stop();
    hasData ||= marker === 0xda;
    const end = marker === 0xda ? nextMarker(bytes, contentEnd) : contentEnd;
    parts.push({ marker, content: bytes.subarray(at + 4, contentEnd), raw: bytes.subarray(at, end) });
    at = end;
  }
  return { parts };
}

function nextMarker(bytes, from) {
  for (let at = bytes.indexOf(0xff, from); at !== -1 && at + 1 < bytes.length; at = bytes.indexOf(0xff, at + 1)) {
    const next = bytes[at + 1];
    // Smaller ones are data, and those from 0xd0 to 0xd7 only divide it.
    if (next >= 0xc0 && next !== 0xff && (next < 0xd0 || next > 0xd7)) return at;
  }
  return bytes.length;
}

const damaged = () => new Unreadable("the JPEG is damaged");
