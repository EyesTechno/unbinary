import { posix } from "node:path";
import { Unreadable } from "./limits.js";
import { shortName } from "./parts.js";
import { Phrase, say } from "./phrase.js";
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
  [`${OFFICE}/package/2006/relationships`]: "rel",
  [`${OFFICE}/package/2006/metadata/core-properties`]: "core",
  [`${OFFICE}/officeDocument/2006/extended-properties`]: "app",
  [`${STRICT}/officeDocument/extendedProperties`]: "app",
  [`${OFFICE}/officeDocument/2006/custom-properties`]: "custom",
  [`${STRICT}/officeDocument/customProperties`]: "custom",
  "http://purl.org/dc/elements/1.1/": "dc",
  [`${OFFICE}/presentationml/2006/main`]: "p",
  [`${STRICT}/presentationml/main`]: "p",
  "http://schemas.microsoft.com/office/powerpoint/2018/8/main": "p188",
  "http://schemas.microsoft.com/office/spreadsheetml/2009/9/main": "x14",
  "http://schemas.microsoft.com/office/excel/2006/main": "xm",
  "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments": "tc",
  [`${OFFICE}/drawingml/2006/main`]: "a",
  [`${STRICT}/drawingml/main`]: "a",
  [`${OFFICE}/drawingml/2006/spreadsheetDrawing`]: "xdr",
  [`${STRICT}/drawingml/spreadsheetDrawing`]: "xdr",
  [`${OFFICE}/drawingml/2006/chart`]: "c",
  [`${STRICT}/drawingml/chart`]: "c",
  [`${OFFICE}/drawingml/2006/diagram`]: "dgm",
  [`${STRICT}/drawingml/diagram`]: "dgm",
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
    if (open !== "rel:Relationship") continue;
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

// Without the ones that change on their own: dates, times, counts, the last user and the program.
const PROPERTIES = {
  "dc:title": "Title",
  "dc:subject": "Subject",
  "dc:creator": "Author",
  "app:Manager": "Manager",
  "app:Company": "Company",
  "core:category": "Category",
  "core:keywords": "Keywords",
  "dc:description": "Description",
  "core:contentStatus": "Status",
  "core:version": "Version",
  "dc:language": "Language",
  "app:HyperlinkBase": "Base of the links",
};

// What Microsoft Office says about the file, and LibreOffice then keeps with the properties that the author added.
const WRITTEN_BY_OFFICE = {
  __proto__: null,
  AppVersion: /^\d+\.\d{4}$/,
  DocSecurity: /^0$/,
  HyperlinksChanged: /^(0|1|true|false)$/,
  LinksUpToDate: /^(0|1|true|false)$/,
  ScaleCrop: /^(0|1|true|false)$/,
  ShareDoc: /^(0|1|true|false)$/,
};

// What the document says about itself, and the properties that its author added.
export function propertyLines(zip) {
  return showProperties(PROPERTIES, function* () {
    for (const { type, part } of relationships(zip, "")) {
      if (!/(core|extended|custom)-?properties$/i.test(type) || !part || !zip.has(part)) continue;
      for (const item of readOfficeTree(zip, part).children) {
        yield item.name === "custom:property" ? { ...item, custom: item.attributes.name } : item;
      }
    }
  });
}

// One line for each property that is not empty. `titles` has the known ones, in the order to show them.
export function* showProperties(titles, readItems) {
  const lines = linesOrReason(() => {
    const items = [...readItems()].filter((item) => item.name && textOf(item));
    const known = Object.entries(titles).flatMap(([name, title]) =>
      items.filter((item) => item.name === name).map((item) => `${title}: ${oneLine(item)}`),
    );
    const custom = items.filter(
      (item) => item.custom !== undefined && !WRITTEN_BY_OFFICE[item.custom]?.test(oneLine(item)),
    );
    return [...known, ...custom.map((item) => `${item.custom} (custom): ${oneLine(item)}`)];
  });
  yield* section("Properties", lines);
}

// The lines that `read` gives or, if that part of the file is damaged, one that says it. The rest can still be read.
export function linesOrReason(read) {
  try {
    return [...read()];
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    return [`(not shown: ${error.message})`];
  }
}

const oneLine = (item) => textOf(item).replace(/\s*[\r\n]\s*/g, "<br>");

export function* section(title, lines) {
  if (lines.length === 0) return;
  yield "";
  yield `== ${title}`;
  yield* lines;
}

// All the text inside an element.
export const textOf = ({ children }) =>
  children
    .map((item) => (typeof item === "string" ? item : textOf(item)))
    .join("")
    .trim();

export const child = (element, name) => element?.children.find((item) => item.name === name);

// Goes through every element inside another, in order.
export function* descendants(element) {
  for (const item of element.children) {
    if (typeof item === "string") continue;
    yield item;
    yield* descendants(item);
  }
}

// The text of a paragraph of a drawing.
export function paragraphText(element) {
  let text = "";
  for (const { name, children } of descendants(element)) {
    if (name === "a:t") text += children.filter((item) => typeof item === "string").join("");
    else if (name === "a:br") text += "<br>";
  }
  return text.trim();
}

// The elements inside another, without the ones in `skip`.
export function* contents(element, skip) {
  for (const item of element.children) {
    if (typeof item === "string" || skip.has(item.name)) continue;
    // The same content twice, for new and for old versions of Office.
    if (item.name === "mc:AlternateContent") {
      const chosen = child(item, "mc:Choice") ?? child(item, "mc:Fallback");
      if (chosen) yield* contents(chosen, skip);
    } else yield item;
  }
}

// What a drawing links to, such as images, charts and embedded files.
export function drawingLinks(drawing, links) {
  const found = new Set();
  for (const { attributes } of descendants(drawing)) {
    for (const name of ["r:embed", "r:link", "r:id", "r:dm"]) {
      const link = attributes[name] && links.find(({ id }) => id === attributes[name]);
      if (link) found.add(link);
    }
  }
  return [...found];
}

export function linkedParts(zip, drawing, links) {
  const names = drawingLinks(drawing, links).map(({ part, url }) => (part ? shortName(zip, part) : url));
  return [...new Set(names)].map((name) => `[${name}]`).join("");
}

// `label` is a text or a phrase.
export function* withLabel(label, lines) {
  let first = true;
  for (const line of lines) {
    yield first ? joinLabel(label, String(line).trimStart()) : line;
    first = false;
  }
  if (first) yield label.trimEnd();
}

const joinLabel = (label, text) => (label instanceof Phrase ? say`${label}${text}` : label + text);

// The same characters as the check boxes of new versions of Word, which are part of the text.
export const checkBox = (isChecked) => (isChecked ? "☒" : "☐");

// Files say yes in two ways.
export const isTrue = (value) => value === "1" || value === "true";

export function required(value, what) {
  if (value === undefined) throw new Unreadable(`${what} is missing`);
  return value;
}
