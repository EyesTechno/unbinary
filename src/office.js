import { posix } from "node:path";
import { sha256 } from "./checksum.js";
import { Unreadable } from "./limits.js";
import { readXml, readXmlTree } from "./xml.js";

const OFFICE = "http://schemas.openxmlformats.org";
// The "Strict" variant of the same formats.
const STRICT = "http://purl.oclc.org/ooxml";

const PREFIXES = {
  [`${OFFICE}/wordprocessingml/2006/main`]: "w",
  [`${STRICT}/wordprocessingml/main`]: "w",
  [`${OFFICE}/spreadsheetml/2006/main`]: "s",
  [`${STRICT}/spreadsheetml/main`]: "s",
  [`${OFFICE}/officeDocument/2006/relationships`]: "r",
  [`${STRICT}/officeDocument/relationships`]: "r",
  [`${OFFICE}/package/2006/relationships`]: "p",
  [`${OFFICE}/markup-compatibility/2006`]: "mc",
  [`${OFFICE}/officeDocument/2006/math`]: "m",
  [`${STRICT}/officeDocument/math`]: "m",
};

export const readOfficeXml = (zip, part) => readXml(zip.read(part), PREFIXES);
export const readOfficeTree = (zip, part) => readXmlTree(zip.read(part), PREFIXES);

export const isZip = (file) => file.bytes.length > 4 && file.bytes.readUInt32LE(0) === 0x04034b50;

// The main part of a document, or undefined if its first element is not `root`, such as "w:document".
export function findMainPart(file, root) {
  if (!isZip(file) || !file.zip.has("_rels/.rels")) return undefined;
  const main = relationships(file.zip, "").find(({ type }) => type === "officeDocument")?.part;
  if (!main || !file.zip.has(main) || !main.toLowerCase().endsWith(".xml")) return undefined;
  for (const { open } of readOfficeXml(file.zip, main)) {
    if (open) return open === root ? main : undefined;
  }
  return undefined;
}

// What a part links to: { id, type, part } or, outside the file, { id, type, url }.
export function relationships(zip, part) {
  const file = posix.join(posix.dirname(part), "_rels", `${posix.basename(part)}.rels`);
  if (!zip.has(file)) return [];
  const found = [];
  for (const { open, attributes } of readOfficeXml(zip, file)) {
    if (open !== "p:Relationship") continue;
    const { Id: id, Type: type = "", Target: target = "", TargetMode: mode } = attributes;
    const link = { id, type: type.slice(type.lastIndexOf("/") + 1) };
    if (mode === "External") link.url = target;
    else link.part = resolve(part, target);
    found.push(link);
  }
  return found;
}

function resolve(from, target) {
  let path = target;
  try {
    path = decodeURIComponent(target);
  } catch {
    // Not a valid URL, so take it as it is.
  }
  return posix.join("/", path.startsWith("/") ? "" : posix.dirname(from), path).slice(1);
}

// Every part with its checksum. Styles, images, macros and settings only show up here.
export function* listParts(zip) {
  yield "";
  yield "== Parts";
  for (const name of zip.names) {
    if (name.endsWith("/")) continue;
    const content = zip.read(name);
    yield `${name} ${content.length} bytes ${sha256(content).slice(0, 16)}`;
  }
}

export const child = (element, name) => element?.children.find((item) => item.name === name);

// Goes through every element inside another, in order.
export function* descendants(element) {
  for (const item of element.children) {
    if (typeof item === "string") continue;
    yield item;
    yield* descendants(item);
  }
}

export function required(value, what) {
  if (value === undefined) throw new Unreadable(`${what} is missing`);
  return value;
}
