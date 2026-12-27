import { child, section, withLabel } from "../src/office.js";
import { hasBody, propertyLines, Reader, readTree } from "../src/opendocument.js";
import { OpenDocumentFormats } from "../src/opendocument-formats.js";
import { listOfficeParts } from "../src/parts.js";
import { say } from "../src/phrase.js";

// LibreOffice writes these again on its own, for example in all the slides after a new one.
const FIELDS = {
  "text:page-number": "[slide number]",
  "text:date": "[date]",
  "text:time": "[time]",
};
const COMMENTS = new Set(["office:annotation", "officeooo:annotation"]);
// The names that LibreOffice gives to the pages that nobody named.
const NO_NAME = /^page\d+$/;

export default {
  id: "opendocument-presentation",
  title: "OpenDocument presentation and drawing",
  extensions: ["odp", "otp", "odg", "otg"],

  matches: (file) => hasBody(file, "office:presentation") || hasBody(file, "office:drawing"),

  *lines({ zip }) {
    const document = readTree(zip, "content.xml");
    const body = child(document, "office:body").children.find(({ name }) => name);
    const styles = new Map();
    for (const { name, attributes, children } of child(document, "office:automatic-styles")?.children ?? []) {
      if (name === "style:style")
        styles.set(attributes["style:name"], child({ children }, "style:drawing-page-properties")?.attributes);
    }
    const footers = new Map();
    for (const { name, attributes, children } of body.children) {
      if (name === "presentation:footer-decl") footers.set(attributes["presentation:name"], children.join(""));
    }

    const formats = new OpenDocumentFormats(zip, document, FIELDS);
    const isDrawing = body.name === "office:drawing";
    let first = true;
    for (const page of body.children) {
      if (page.name !== "draw:page") continue;
      if (!first) yield "";
      first = false;
      const style = styles.get(page.attributes["draw:style-name"]) ?? {};
      const [title, ...lines] = isDrawing ? drawingLines(zip, page) : slideLines(zip, page, style, footers);
      yield title;
      yield* lines;
      const place = title.replace(/^== (Slide|Page)/, (_, kind) => kind.toLowerCase()).replace(/ \(hidden\)$/, "");
      formats.readPage(page, `Formats of the ${place}`);
    }
    for (const { title, lines } of formats.sections(isDrawing ? "pages" : "slides")) yield* section(title, lines);
    yield* propertyLines(zip);
    yield* listOfficeParts(zip);
  },
};

function* drawingLines(zip, page) {
  const { "draw:name": name = "" } = page.attributes;
  yield `== Page${name && !NO_NAME.test(name) ? `: ${name}` : ""}`;
  yield* shapeLines(zip, page);
  yield* commentLines(page);
}

function* slideLines(zip, page, style, footers) {
  // The title is in the first line, which git diff repeats after each "@@".
  const title = [...shapesOf(page)].find(
    (shape) => shape.attributes["presentation:class"] === "title" && textOf(zip, shape).length > 0,
  );
  const hidden = style["presentation:visibility"] === "hidden" ? " (hidden)" : "";
  yield `== Slide${title ? `: ${textOf(zip, title).join("<br>")}` : ""}${hidden}`;
  yield* shapeLines(zip, page, title);

  const footer =
    style["presentation:display-footer"] === "true" && footers.get(page.attributes["presentation:use-footer-name"]);
  if (footer) yield say`[footer] ${footer}`;
  const notes = child(page, "presentation:notes");
  const lines = notes ? [...shapeLines(zip, notes)] : [];
  if (lines.length > 0) yield* withLabel(say`[notes] `, lines);
  yield* commentLines(page);
}

function* shapeLines(zip, page, title) {
  for (const shape of shapesOf(page)) if (shape !== title) yield* textOf(zip, shape);
}

// Shapes in the order of the file, which goes from back to front, with the ones inside groups.
function* shapesOf(element) {
  for (const item of element.children) {
    if (item.name === "draw:g") yield* shapesOf(item);
    else if (item.name?.startsWith("draw:") && item.attributes["presentation:placeholder"] !== "true") yield item;
  }
}

// The lines of a shape, or none if it only has what LibreOffice fills in.
function textOf(zip, shape) {
  const lines = [...new Reader({ children: [] }, { fields: FIELDS, zip }).blocks({ children: [shape] })];
  const fields = Object.values(FIELDS);
  return lines.some((line) => line.trim() && !fields.includes(line)) ? lines : [];
}

function* commentLines(page) {
  for (const comment of page.children) {
    if (!COMMENTS.has(comment.name)) continue;
    const author = child(comment, "dc:creator")?.children.join("") ?? "";
    yield* withLabel(say`[comment] ${author}: `, new Reader({ children: [] }).blocks(comment));
  }
}
