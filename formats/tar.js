import { isUtf8 } from "node:buffer";
import { gunzipSync } from "node:zlib";
import { checksum } from "../src/checksum.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { compareTexts } from "../src/order.js";

const BLOCK = 512;
const LINKS = { 1: "same file as", 2: "link to" };
const KINDS = { 3: "character device", 4: "block device", 5: "folder", 6: "pipe" };
// Links, devices and folders.
const WITHOUT_CONTENT = /^[1-6]$/;

export default {
  id: "tar",
  title: "tar and gzip",
  extensions: ["tar", "tgz", "gz", "svgz"],

  matches: ({ bytes }) => isGzip(bytes) || isHeader(bytes.subarray(0, BLOCK)),

  *lines({ bytes }) {
    const content = isGzip(bytes) ? unpack(bytes) : bytes;
    if (isHeader(content.subarray(0, BLOCK))) yield* tarLines(content);
    else if (isUtf8(content) && !content.includes(0)) {
      const lines = content.toString().split(/\r?\n/);
      if (lines.at(-1) === "") lines.pop();
      yield* lines;
    } else yield `Content: ${checksum(content)}`;
  },
};

const isGzip = (bytes) => bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8;

function unpack(bytes) {
  try {
    return gunzipSync(bytes, { maxOutputLength: LIMITS.unpackedBytes });
  } catch (error) {
    if (error.code === "ERR_BUFFER_TOO_LARGE") throw new Unreadable("its content is too large once unpacked");
    throw new Unreadable("the gzip data is damaged");
  }
}

function* tarLines(bytes) {
  const { entries, comment } = readEntries(bytes);
  yield "== Files";
  if (comment) yield `Comment: ${comment}`;
  // The order depends on the disk of who made it. For a name that repeats, the last one is what counts.
  entries.sort((a, b) => compareTexts(a.name, b.name));
  for (const entry of entries) yield `${entry.name} ${entry.mode} ${describe(entry)}`;
}

function describe({ type, link, content, hasHoles }) {
  if (LINKS[type]) return `${LINKS[type]} ${link}`;
  return KINDS[type] ?? `${checksum(content)}${hasHoles ? " without its holes" : ""}`;
}

function readEntries(bytes) {
  const entries = [];
  let comment;
  // What some entries say about the next one, because it does not fit in its header.
  let next = {};
  let at = 0;
  while (at + BLOCK <= bytes.length) {
    const header = bytes.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    if (!isHeader(header)) throw damaged();
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
    at = type === "S" ? afterHoles(bytes, at) : at + BLOCK;

    const size = WITHOUT_CONTENT.test(type) ? 0 : (next.size ?? number(header, 124, 12));
    if (!Number.isSafeInteger(size) || size < 0 || at + size > bytes.length) throw damaged();
    const content = bytes.subarray(at, at + size);
    at += Math.ceil(size / BLOCK) * BLOCK;

    if (type === "L") next.path = text(content);
    else if (type === "K") next.linkpath = text(content);
    else if (type === "x" || type === "X") Object.assign(next, readRecords(content));
    else if (type === "g") comment = readRecords(content).comment ?? comment;
    else {
      entries.push(readEntry(header, type, content, next));
      if (entries.length > LIMITS.zipEntries) throw new Unreadable(`it has more than ${LIMITS.zipEntries} parts`);
      next = {};
    }
  }
  return { entries, comment };
}

// Files with holes can have more blocks after the header, which say where the holes are.
function afterHoles(bytes, start) {
  let at = start + BLOCK;
  let hasMore = bytes[start + 482];
  while (hasMore) {
    if (at + BLOCK > bytes.length) throw damaged();
    hasMore = bytes[at + 504];
    at += BLOCK;
  }
  return at;
}

function readEntry(header, type, content, own) {
  const isUstar = header.toString("latin1", 257, 263) === "ustar\0";
  const prefix = isUstar ? text(header.subarray(345, 500)) : "";
  const name = own.path ?? (prefix && `${prefix}/`) + text(header.subarray(0, 100));
  return {
    // Only some programs put a "/" at the end of folders.
    name: name.replace(/(?<=.)\/+$/, ""),
    mode: (number(header, 100, 8) & 0o7777).toString(8).padStart(3, "0"),
    // Very old programs only mark a folder with the end of its name.
    type: type === "0" && name.endsWith("/") ? "5" : type,
    link: own.linkpath ?? text(header.subarray(157, 257)),
    content,
    hasHoles: type === "S" || own.hasHoles,
  };
}

// The first block of each file has the sum of its own bytes, where the sum itself counts as spaces.
function isHeader(header) {
  if (header.length < BLOCK) return false;
  let sum = 0;
  let signed = 0;
  for (let at = 0; at < BLOCK; at++) {
    const byte = at >= 148 && at < 156 ? 32 : header[at];
    sum += byte;
    signed += byte > 127 ? byte - 256 : byte;
  }
  const expected = number(header, 148, 8);
  return expected === sum || expected === signed;
}

// In octal, or in binary if it does not fit.
function number(header, at, length) {
  if (header[at] === 0x80) return Number(`0x${header.toString("hex", at + 1, at + length)}`);
  const digits = /^[ \0]*([0-7]*)[ \0]/.exec(`${header.toString("latin1", at, at + length)} `)?.[1];
  return digits === undefined ? Number.NaN : Number.parseInt(digits || "0", 8);
}

// Each record is its length, a name and a value, such as "20 path=folder/file\n".
function readRecords(content) {
  const records = {};
  for (let at = 0; at < content.length && content[at] !== 0; ) {
    const [start, length] = /^(\d{1,9}) /.exec(content.toString("latin1", at, at + 10)) ?? [];
    const end = at + Number(length);
    const equals = content.indexOf("=", at);
    if (!start || end > content.length || equals === -1 || equals >= end) throw damaged();
    const name = content.toString("utf8", at + start.length, equals);
    const value = content.toString("utf8", equals + 1, end - 1);
    if (name === "size") records.size = /^\d+$/.test(value) ? Number(value) : Number.NaN;
    else if (name === "GNU.sparse.name") records.path = value;
    else if (name.startsWith("GNU.sparse.")) records.hasHoles = true;
    else if (["path", "linkpath", "comment"].includes(name)) records[name] = value;
    at = end;
  }
  return records;
}

const text = (bytes) => bytes.toString("utf8", 0, bytes.includes(0) ? bytes.indexOf(0) : bytes.length);

const damaged = () => new Unreadable("the tar file is damaged");
