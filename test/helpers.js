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

// Converts a file with these bytes, the way git diff would.
export async function convertBytes(t, bytes, limits) {
  const path = join(temporaryFolder(t), "file");
  writeFileSync(path, bytes);
  return convert(path, limits);
}

// The lines before the list of parts and the checksum of the file.
export async function contentOf(t, bytes) {
  const { text, problem } = await convertBytes(t, bytes);
  if (problem) throw new Error(problem);
  const lines = text.split("\n");
  const end = lines.findIndex((line) => line === "== Parts" || line === "== File");
  return lines.slice(0, end - 1);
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
