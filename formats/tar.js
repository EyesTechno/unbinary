import { isUtf8 } from "node:buffer";
import { gunzipSync } from "node:zlib";
import { sha256 } from "../src/checksum.js";
import { LIMITS, Unreadable } from "../src/limits.js";

const BLOCK = 512;
const LINKS = { 1: "same file as", 2: "link to" };
const DEVICES = { 3: "character device", 4: "block device", 6: "pipe" };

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
const checksum = (content) => `${content.length} bytes ${sha256(content).slice(0, 16)}`;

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
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const { name, mode, type, link, content, hasHoles } of entries) {
    const file = `${checksum(content)}${hasHoles ? " without its holes" : ""}`;
    const what = LINKS[type] ? `${LINKS[type]} ${link}` : (DEVICES[type] ?? (type === "5" ? "folder" : file));
    yield `${name} ${mode} ${what}`;
  }
}

function readEntries(bytes) {
  const entries = [];
  let comment;
  // What some entries say about the next one, because it does not fit in its header.
  let next = {};
  for (let at = 0; at + BLOCK <= bytes.length; ) {
    const header = bytes.subarray(at, at + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    if (!isHeader(header)) throw damaged();
    at += BLOCK;
    const type = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
    if (type === "S") {
      // Files with holes can have more blocks here, which say where the holes are.
      for (let more = header[482]; more; at += BLOCK) {
        if (at + BLOCK > bytes.length) throw damaged();
        more = bytes[at + 504];
      }
    }
    const hasContent = !/^[1-6]$/.test(type);
    const size = hasContent ? (next.size ?? number(header, 124, 12)) : 0;
    if (!Number.isSafeInteger(size) || size < 0 || at + size > bytes.length) throw damaged();
    const content = bytes.subarray(at, at + size);
    at += Math.ceil(size / BLOCK) * BLOCK;

    if (type === "L") next.path = text(content);
    else if (type === "K") next.linkpath = text(content);
    else if (type === "x" || type === "X") Object.assign(next, readRecords(content));
    else if (type === "g") ({ comment } = { comment, ...readRecords(content) });
    else {
      const isUstar = header.toString("latin1", 257, 263) === "ustar\0";
      const prefix = isUstar ? text(header.subarray(345, 500)) : "";
      const name = next.path ?? (prefix && `${prefix}/`) + text(header.subarray(0, 100));
      entries.push({
        // Only some programs put a "/" at the end of folders.
        name: name.replace(/(?<=.)\/+$/, ""),
        mode: (number(header, 100, 8) & 0o7777).toString(8).padStart(3, "0"),
        // Very old programs only mark a folder with the end of its name.
        type: type === "0" && name.endsWith("/") ? "5" : type,
        link: next.linkpath ?? text(header.subarray(157, 257)),
        content,
        hasHoles: type === "S" || next.hasHoles,
      });
      if (entries.length > LIMITS.zipEntries) throw new Unreadable(`it has more than ${LIMITS.zipEntries} parts`);
      next = {};
    }
  }
  return { entries, comment };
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
