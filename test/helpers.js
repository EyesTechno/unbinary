import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { convert } from "../src/convert.js";

// A folder that is deleted when the test ends.
export function temporaryFolder(t) {
  const folder = mkdtempSync(join(tmpdir(), "unbinary test "));
  t.after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));
  return folder;
}

// The configuration of the person who runs the tests must not change the results, or be changed.
export function ignoreGitConfig() {
  process.env.GIT_CONFIG_GLOBAL = join(import.meta.dirname, "no-such-file");
  process.env.GIT_CONFIG_NOSYSTEM = "1";
}

// Runs git in a folder, and gives what it writes.
export function git(folder, ...args) {
  const author = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
  return execFileSync("git", [...author, ...args], { cwd: folder, encoding: "utf8" });
}

// Converts a file with these bytes, the way git diff would.
export async function convertBytes(t, bytes, limits) {
  const path = join(temporaryFolder(t), "file");
  writeFileSync(path, bytes);
  // test/page/formats.test.js sets it, to run the same tests with the code of the page.
  const { PAGE_CODE } = process.env;
  if (PAGE_CODE) return convertInPage(PAGE_CODE, path, limits);
  return convert(path, limits);
}

function convertInPage(code, path, { seconds = 30, ...limits } = {}) {
  const args = [join(import.meta.dirname, "page/child.js"), code, path, JSON.stringify(limits)];
  try {
    return JSON.parse(
      execFileSync(process.execPath, args, { timeout: seconds * 1000, killSignal: "SIGKILL", maxBuffer: Infinity }),
    );
  } catch (error) {
    // The page also stops the worker from outside.
    if (error.code === "ETIMEDOUT") return { problem: `it took more than ${seconds} seconds` };
    throw error;
  }
}

// The lines before the list of parts and the checksum of the file.
export async function contentOf(t, bytes) {
  const { text, problem } = await convertBytes(t, bytes);
  if (problem) throw new Error(problem);
  const lines = text.split("\n");
  const end = lines.findIndex((line) => line === "== Parts" || line === "== File");
  return lines.slice(0, end - 1);
}

// Numbers that look random, below a limit. They are the same in every run, so what fails once fails again.
export function makeRandom(seed) {
  let number = seed;
  return (limit) => {
    number = (number * 48271) % 2147483647;
    return number % limit;
  };
}

// The place where each of these parts starts, if the first one starts at `start` and they go one after another.
export function placesOf(parts, start) {
  let next = start;
  return parts.map(({ length }) => {
    const place = next;
    next += length;
    return place;
  });
}

// What a command writes to its output and to its errors, as text.
export function captureOutput() {
  const output = { out: "", error: "" };
  const makeStream = (name) => ({
    write(text) {
      output[name] += text;
    },
  });
  return { output, streams: [makeStream("out"), makeStream("error")] };
}

// Makes a ZIP file from { name: text or bytes }, or from a list of [name, content] to repeat names.
export function makeZip(parts, change = () => {}) {
  const files = [];
  const directory = [];
  let offset = 0;
  const entries = Array.isArray(parts) ? parts : Object.entries(parts);
  for (const [name, content] of entries) {
    const bytes = Buffer.from(content);
    const packed = deflateRawSync(bytes);
    const entry = { flags: 0, method: 8, crc: crc32(bytes), packedSize: packed.length, size: bytes.length };
    change(name, entry);
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(entry.flags, 2);
    fields.writeUInt16LE(entry.method, 4);
    fields.writeUInt32LE(entry.crc, 10);
    fields.writeUInt32LE(entry.packedSize, 14);
    fields.writeUInt32LE(entry.size, 18);
    fields.writeUInt16LE(Buffer.byteLength(name), 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), fields, Buffer.from(name), packed]);
    const rest = Buffer.alloc(14);
    rest.writeUInt32LE(offset, 10);
    directory.push(Buffer.from("PK\x01\x02\x14\0", "latin1"), fields, rest.subarray(0, 14), Buffer.from(name));
    files.push(local);
    offset += local.length;
  }
  const listing = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, listing, end]);
}

const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

// The XML that links a part to others, from { id: [type, target] }. A target with ":" is outside the file.
export function relationshipsXml(links) {
  const items = Object.entries(links).map(([id, [type, target]]) => {
    const mode = target.includes(":") ? ' TargetMode="External"' : "";
    return `<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${target}"${mode}/>`;
  });
  return `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
}

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NAMESPACES = `xmlns:w="${WORD}" xmlns:r="${OFFICE}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"`;

export const wordXml = (root, content) => `<?xml version="1.0"?><w:${root} ${NAMESPACES}>${content}</w:${root}>`;

export const wordParts = (body, links = {}, parts = {}) => ({
  "_rels/.rels": relationshipsXml({ rId1: ["officeDocument", "word/document.xml"] }),
  "word/_rels/document.xml.rels": relationshipsXml(links),
  "word/document.xml": wordXml("document", `<w:body>${body}</w:body>`),
  ...parts,
});

export const makeWord = (...args) => makeZip(wordParts(...args));

const SECTOR = 512;
const pad = (bytes, size) => Buffer.concat([bytes, Buffer.alloc((size - (bytes.length % size)) % size)]);
const numbers = (list) => {
  const bytes = Buffer.alloc(list.length * 4);
  list.forEach((value, index) => bytes.writeUInt32LE(value >>> 0, index * 4));
  return bytes;
};

// Makes the container of the old Office files from { name: bytes }. With "folder/name", the stream goes in a folder.
export function makeOle(streams) {
  const [END, FREE] = [-2, -1];
  const table = [];
  const sectors = [];
  const place = (bytes) => {
    const start = sectors.length;
    const count = Math.ceil(bytes.length / SECTOR);
    for (let index = 0; index < count; index++) {
      sectors.push(pad(bytes.subarray(index * SECTOR, (index + 1) * SECTOR), SECTOR));
      table.push(index === count - 1 ? END : start + index + 1);
    }
    return count === 0 ? END : start;
  };

  const small = [];
  const smallTable = [];
  const entries = [{ name: "Root Entry", type: 5, child: FREE, right: FREE }];
  const add = (parent, entry) => {
    entries.push({ right: entries[parent].child, child: FREE, start: 0, size: 0, ...entry });
    entries[parent].child = entries.length - 1;
    return entries.length - 1;
  };
  const folders = new Map();
  for (const [path, content] of Object.entries(streams)) {
    const bytes = Buffer.from(content);
    const [name, folder] = path.split("/").reverse();
    if (folder && !folders.has(folder)) folders.set(folder, add(0, { name: folder, type: 1 }));
    let start;
    if (bytes.length >= 4096) start = place(bytes);
    else {
      start = smallTable.length;
      const pieces = Math.ceil(bytes.length / 64);
      for (let index = 0; index < pieces; index++) smallTable.push(index === pieces - 1 ? END : start + index + 1);
      small.push(pad(bytes, 64));
    }
    add(folder ? folders.get(folder) : 0, { name, type: 2, start, size: bytes.length });
  }
  const all = Buffer.concat(small);
  Object.assign(entries[0], { start: place(all), size: all.length });
  const smallStart = place(numbers(smallTable));

  const directory = entries.map(({ name, type, child, right, start, size }) => {
    const entry = Buffer.alloc(128);
    entry.write(name, "utf16le");
    entry.writeUInt16LE(name.length * 2 + 2, 64);
    entry[66] = type;
    numbers([FREE, right, child]).copy(entry, 68);
    numbers([start, size]).copy(entry, 116);
    return entry;
  });
  const directoryStart = place(Buffer.concat(directory));
  // The table has a place for itself, and here it always fits in the header.
  const tableCount = Math.ceil(sectors.length / 127);
  const tableStart = sectors.length;
  for (let index = 0; index < tableCount; index++) table.push(-3);
  while (table.length < tableCount * 128) table.push(FREE);
  const header = Buffer.alloc(SECTOR, 255);
  Buffer.from("d0cf11e0a1b11ae1", "hex").copy(header);
  header.fill(0, 8, 76);
  [0x3e, 3, 0xfffe, 9, 6].forEach((value, index) => header.writeUInt16LE(value, 24 + index * 2));
  numbers([tableCount, directoryStart, 0, 4096, smallStart, 1, END, 0]).copy(header, 44);
  numbers(Array.from({ length: tableCount }, (_, index) => tableStart + index)).copy(header, 76);
  return Buffer.concat([header, ...sectors, numbers(table)]);
}

// The stream with the properties of an old Office file, from { id: text } or a list of them for each part.
export function makeProperties(...sets) {
  const parts = sets.map(({ names = {}, ...values }) => {
    const items = Object.entries({ 1: 1252, ...values }).map(([id, value]) => {
      if (typeof value === "string")
        return [id, Buffer.concat([numbers([30, value.length + 1]), pad(Buffer.from(`${value}\0`, "latin1"), 4)])];
      return [id, Buffer.concat([numbers([id === "1" ? 2 : 3]), numbers([value])])];
    });
    const list = Object.entries(names).flatMap(([id, name]) => [
      numbers([id, name.length + 1]),
      Buffer.from(`${name}\0`, "latin1"),
    ]);
    if (list.length > 0) items.push([0, pad(Buffer.concat([numbers([list.length / 2]), ...list]), 4)]);
    const contents = items.map(([, bytes]) => bytes);
    const start = 8 + items.length * 8;
    const places = placesOf(contents, start);
    const size = start + Buffer.concat(contents).length;
    const table = items.flatMap(([id], index) => [id, places[index]]);
    return Buffer.concat([numbers([size, items.length, ...table]), ...contents]);
  });
  const places = placesOf(parts, 28 + parts.length * 20);
  const list = places.map((place) => Buffer.concat([Buffer.alloc(16), numbers([place])]));
  return Buffer.concat([Buffer.from([0xfe, 0xff, 0, 0]), Buffer.alloc(20), numbers([parts.length]), ...list, ...parts]);
}
