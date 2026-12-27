import { equation, isEquation } from "../src/equations.js";
import { graphicLines } from "../src/graphics.js";
import { withMerged } from "../src/merged-cells.js";
import {
  child,
  contents,
  findMainPart,
  linkedParts,
  propertyLines,
  readOfficeTree,
  relationships,
  section,
  withLabel,
} from "../src/office.js";
import { listOfficeParts } from "../src/parts.js";
import { say } from "../src/phrase.js";
import { SlideFormats } from "../src/slide-formats.js";
import { readTable } from "../src/slide-tables.js";

const SKIP = new Set(["a:pPr", "a:rPr", "a:endParaRPr", "a:tcPr", "a:tblPr"]);
const TEXT = new Set(["a:t", "m:t"]);
const TITLES = new Set(["title", "ctrTitle"]);
// PowerPoint writes these again on its own, for example in all the slides after a new one.
const SLIDE_NUMBER = "[slide number]";
const DATE = "[date]";
const COMMENTS = { "p:cm": say`[comment]`, "p188:cm": say`[comment]`, "p188:reply": say`[reply]` };

export default {
  id: "powerpoint",
  title: "PowerPoint",
  extensions: ["pptx", "pptm", "potx", "potm", "ppsx", "ppsm"],

  matches: (file) => findMainPart(file, "p:presentation") !== undefined,

  *lines(file) {
    const { zip } = file;
    const main = findMainPart(file, "p:presentation");
    const links = relationships(zip, main);
    const authors = readAuthors(zip, links);
    const presentation = readOfficeTree(zip, main);
    const slides = child(presentation, "p:sldIdLst")?.children ?? [];
    const formats = new SlideFormats(zip, presentation);

    let first = true;
    for (const { name, attributes } of slides) {
      if (name !== "p:sldId") continue;
      if (!first) yield "";
      first = false;
      const part = links.find(({ id }) => id === attributes["r:id"])?.part;
      if (part && zip.has(part)) yield* slideLines(zip, part, authors, formats);
      else {
        yield "== Slide";
        yield "(its content is missing)";
      }
    }
    for (const { title, lines } of formats.sections()) yield* section(title, lines);
    yield* propertyLines(zip);
    yield* listOfficeParts(zip);
  },
};

function* slideLines(zip, part, authors, formats) {
  const slide = readOfficeTree(zip, part);
  const links = relationships(zip, part);
  const content = child(slide, "p:cSld");
  const shapes = [...shapesOf(child(content, "p:spTree"))];

  // The title is in the first line, which git diff repeats after each "@@".
  const title = shapes.find((shape) => TITLES.has(placeholder(shape)) && textOf(shape, links).length > 0);
  const heading = title ? `: ${textOf(title, links).join("<br>")}` : "";
  const hidden = ["0", "false"].includes(slide.attributes.show) ? " (hidden)" : "";
  yield `== Slide${heading}${hidden}`;
  formats.read(part, slide, links, `Formats of the slide${heading}`);

  const background = child(content, "p:bg");
  const image = background ? linkedParts(zip, background, links) : "";
  if (image) yield image;
  for (const shape of shapes) {
    yield* shapeLines(zip, shape, links, shape === title);
    yield* graphicLines(zip, shape, links);
  }

  const partsOf = (type) => links.filter((link) => link.type === type && link.part && zip.has(link.part));
  for (const { part: notes } of partsOf("notesSlide")) yield* notesLines(zip, notes);
  for (const { part: comments } of partsOf("comments")) yield* commentLines(readOfficeTree(zip, comments), authors);
}

// Shapes in the order of the file, which goes from back to front, with the ones inside groups.
function* shapesOf(element) {
  if (!element) return;
  for (const item of contents(element, SKIP)) {
    if (item.name === "p:grpSp") yield* shapesOf(item);
    else yield item;
  }
}

const placeholder = ({ children }) => {
  const properties = children.find(({ name }) => /^p:nv\w+Pr$/.test(name));
  return child(child(properties, "p:nvPr"), "p:ph")?.attributes.type;
};

function* shapeLines(zip, shape, links, isTitle = false) {
  if (shape.name !== "p:sp") {
    const linked = linkedParts(zip, shape, links);
    if (linked) yield linked;
    yield* tableRows(shape, links);
    return;
  }
  // Without the text, because its links are shown there.
  const linked = linkedParts(zip, { children: shape.children.filter(({ name }) => name !== "p:txBody") }, links);
  if (linked) yield linked;
  if (!isTitle) yield* textOf(shape, links);
}

function* tableRows(element, links) {
  for (const item of contents(element, SKIP)) {
    if (item.name !== "a:tbl") {
      yield* tableRows(item, links);
      continue;
    }
    for (const cells of readTable(item)) {
      const texts = cells.map(({ element, merged }) => withMerged(merged, cellText(element, links)));
      yield `| ${texts.join(" | ")} |`;
    }
  }
}

const cellText = (cell, links) => [...paragraphs(cell, links)].join("<br>");

// The lines of a shape, or none if it is empty or only has the number of the slide or the date.
function textOf(shape, links) {
  const body = child(shape, "p:txBody");
  const lines = body ? [...paragraphs(body, links)] : [];
  return lines.some((line) => line.trim() && line !== SLIDE_NUMBER && line !== DATE) ? lines : [];
}

function* paragraphs(element, links) {
  for (const item of contents(element, SKIP)) {
    if (item.name === "a:p") {
      const level = Math.min(8, Number(child(item, "a:pPr")?.attributes.lvl) || 0);
      yield* ("  ".repeat(level) + inline(item, links)).split("\n");
    } else yield* paragraphs(item, links);
  }
}

function inline(element, links) {
  // Text with one link can be in several pieces.
  const pieces = [];
  for (const item of contents(element, SKIP)) {
    const text = textIn(item, links);
    const link = child(child(item, "a:rPr"), "a:hlinkClick")?.attributes["r:id"];
    const url = link && links.find(({ id }) => id === link)?.url;
    if (text && url && pieces.at(-1)?.url === url) pieces.at(-1).text += text;
    else if (text) pieces.push({ text, url });
  }
  return pieces.map(({ text, url }) => (url ? `[${text}](${url})` : text)).join("");
}

function textIn(item, links) {
  const { name, attributes, children } = item;
  if (TEXT.has(name)) return children.filter((part) => typeof part === "string").join("");
  if (name === "a:br") return "\n";
  if (isEquation(name)) return equation(item, (part) => inline(part, links));
  const field = name === "a:fld" ? fieldText(attributes.type) : undefined;
  return field ?? inline(item, links);
}

// What to show for a field that changes on its own, or undefined for the others.
function fieldText(type = "") {
  if (type === "slidenum") return SLIDE_NUMBER;
  return type.startsWith("datetime") ? DATE : undefined;
}

function* notesLines(zip, part) {
  const links = relationships(zip, part);
  const shapes = shapesOf(child(child(readOfficeTree(zip, part), "p:cSld"), "p:spTree"));
  const lines = [...shapes].flatMap((shape) => [...shapeLines(zip, shape, links)]);
  if (lines.length > 0) yield* withLabel(say`[notes] `, lines);
}

// PowerPoint has two kinds of comments: the old ones, and the ones with replies.
function readAuthors(zip, links) {
  const authors = new Map();
  for (const { type, part } of links) {
    if (!["commentAuthors", "authors"].includes(type) || !part || !zip.has(part)) continue;
    for (const { attributes } of readOfficeTree(zip, part).children) {
      if (attributes) authors.set(attributes.id, attributes.name ?? "");
    }
  }
  return authors;
}

function* commentLines(element, authors) {
  for (const item of element.children) {
    if (typeof item === "string") continue;
    const kind = COMMENTS[item.name];
    if (kind) yield* withLabel(say`${kind} ${authors.get(item.attributes.authorId) ?? ""}: `, commentText(item));
    yield* commentLines(item, authors);
  }
}

function commentText(comment) {
  const old = child(comment, "p:text");
  if (old) return old.children.join("").split("\n");
  const body = child(comment, "p188:txBody");
  return body ? paragraphs(body, []) : [];
}
