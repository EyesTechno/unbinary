import { ByteReader } from "./byte-reader.js";
import { damaged } from "./excel-old-records.js";
import { Unreadable } from "./limits.js";

// What a link has, one after the other.
const HAS_ADDRESS = 0x01;
const HAS_PLACE = 0x08;
const HAS_TITLE = 0x10;
const HAS_WINDOW = 0x80;
const HAS_NETWORK_FILE = 0x100;

const URL_KIND = "e0c9ea79f9bace118c8200aa004ba90b";
const FILE_KIND = "0303000000000000c000000000000046";

// Where a link of a cell goes. If the end is damaged, this gives what comes before.
export function readLinkTarget(data) {
  const flags = data.readUInt32LE(28);
  const reader = new ByteReader(data, 32);
  let target = "";
  try {
    if (flags & HAS_TITLE) readText(reader);
    if (flags & HAS_WINDOW) readText(reader);
    if (flags & HAS_NETWORK_FILE) target = readText(reader);
    else if (flags & HAS_ADDRESS) target = readAddress(reader);
    if (target === undefined) return "(of a kind that is not known)";
    if (flags & HAS_PLACE) {
      const place = readText(reader);
      target += target ? `#${place}` : place;
    }
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof Unreadable)) throw error;
    target ||= "(damaged)";
  }
  return target;
}

// Undefined if it is of a kind that is not known.
function readAddress(reader) {
  const kind = reader.bytes.toString("hex", reader.at, reader.at + 16);
  reader.at += 16;
  if (kind === URL_KIND) return readWideText(reader, reader.uint32());
  return kind === FILE_KIND ? readFile(reader) : undefined;
}

// The path has a short form of old versions, and most times also a long one.
function readFile(reader) {
  const up = "..\\".repeat(Math.min(100, reader.uint16()));
  const size = reader.uint32();
  const short = untilZero(reader.bytes.toString("latin1", reader.at, reader.at + size));
  reader.at += size + 24;
  const longSize = reader.uint32();
  if (longSize === 0) return up + short;
  const length = reader.uint32();
  reader.at += 2;
  return up + readWideText(reader, length);
}

const readText = (reader) => readWideText(reader, reader.uint32() * 2);

function readWideText(reader, size) {
  const { bytes, at } = reader;
  if (at + size > bytes.length) throw damaged();
  reader.at += size;
  return untilZero(bytes.toString("utf16le", at, at + size));
}

const untilZero = (text) => text.replace(/\0.*/s, "");
