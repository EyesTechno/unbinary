import { Unreadable } from "../src/limits.js";
import { child, isZip, required, section, textOf } from "../src/office.js";
import { listParts } from "../src/parts.js";
import { XHTML_ENTITIES } from "../src/xhtml-entities.js";
import { pageLines, resolve } from "../src/xhtml.js";
import { readXmlTree } from "../src/xml.js";

const PREFIXES = {
  "urn:oasis:names:tc:opendocument:xmlns:container": "container",
  "http://www.idpf.org/2007/opf": "opf",
  "http://openebook.org/namespaces/oeb-package/1.0/": "opf",
  "http://purl.org/dc/elements/1.1/": "dc",
  "http://purl.org/dc/elements/1.0/": "dc",
};
const CONTAINER = "META-INF/container.xml";
const PAGES = new Set(["application/xhtml+xml", "image/svg+xml", "text/html", "text/x-oeb1-document"]);

// These change on every save, or say which program wrote the file.
const CHANGING = /^(dcterms:modified|calibre:timestamp|generator|sigil version)$/i;

export default {
  id: "epub",
  title: "EPUB",
  extensions: ["epub"],

  matches: (file) => isZip(file) && file.zip.has(CONTAINER),

  *lines({ zip }) {
    const [, ...lines] = bookLines(zip);
    yield* lines;
    yield* listParts(zip);
  },
};

const readTree = (zip, part) => readXmlTree(zip.read(part), PREFIXES, XHTML_ENTITIES);

// It starts with an empty line, like all the sections.
function* bookLines(zip) {
  const files = child(readTree(zip, CONTAINER), "container:rootfiles");
  const main = required(child(files, "container:rootfile")?.attributes["full-path"], "list of chapters");
  const book = readTree(zip, main);
  const items = new Map();
  for (const { name, attributes } of child(book, "opf:manifest")?.children ?? []) {
    if (name === "opf:item") items.set(attributes.id, { ...attributes, part: resolve(attributes.href ?? "", main) });
  }
  const chapters = (child(book, "opf:spine")?.children ?? []).filter(({ name }) => name === "opf:itemref");
  const used = new Set(chapters.map(({ attributes }) => attributes.idref));

  const contents = [...items.values()].find(
    ({ id, properties = "" }) => !used.has(id) && properties.split(/\s+/).includes("nav"),
  );
  if (contents) yield* chapterLines(zip, "Contents", contents);
  for (const { attributes } of chapters) {
    const title = attributes.linear === "no" ? "Chapter outside the main order" : "Chapter";
    yield* chapterLines(zip, title, items.get(attributes.idref) ?? { part: attributes.idref });
  }
  yield* section("Properties", propertyLines(child(book, "opf:metadata")));
}

function chapterLines(zip, title, { part, "media-type": type }) {
  let lines;
  if (!zip.has(part)) lines = ["(its content is missing)"];
  else if (!PAGES.has(type)) lines = [`[${part}]`];
  else {
    try {
      lines = pageLines(zip.read(part), part);
    } catch (error) {
      // The other chapters can still be read.
      if (!(error instanceof Unreadable)) throw error;
      lines = [`(not shown: ${error.message})`];
    }
  }
  return section(`${title} (${part})`, lines.length > 0 ? lines : ["(no text)"]);
}

// "title: Moby Dick", in the order of the file. Properties about another one go after it, like "creator, role: aut".
function propertyLines(metadata) {
  const lines = [];
  const all = [...(metadata?.children ?? [])].flatMap((item) =>
    /^opf:(dc|x)-metadata$/.test(item.name) ? item.children : item,
  );
  const names = new Map(
    all.filter(({ attributes }) => attributes?.id).map((item) => [`#${item.attributes.id}`, item.name]),
  );
  for (const { name, attributes, children } of all) {
    if (!name) continue;
    let key = name.replace(/^\w+:/, "");
    if (name === "opf:meta") key = attributes.property ?? attributes.name ?? "";
    else if (name === "opf:link" && attributes.rel) key = `link (${attributes.rel})`;
    const value = textOf({ children }) || attributes.content || attributes.href;
    const about = names.get(attributes.refines)?.replace(/^\w+:/, "");
    if (value && !CHANGING.test(key)) lines.push(`${about ? `${about}, ` : ""}${key}: ${value}`);
  }
  return lines;
}
