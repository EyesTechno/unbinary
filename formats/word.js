import { equation, isEquation } from "../src/equations.js";
import { LARGEST_WITH_FORMATS, TOO_LARGE } from "../src/formatting.js";
import { graphicLines } from "../src/graphics.js";
import {
  child,
  contents,
  findMainPart,
  linkedParts,
  listParts,
  propertyLines,
  readOfficeTree,
  relationships,
  section,
  withLabel,
} from "../src/office.js";
import { say } from "../src/phrase.js";
import { WordFormats } from "../src/word-formats.js";
import { styleLines } from "../src/word-styles.js";

const NOTES = { footnotes: "w:footnote", endnotes: "w:endnote" };
const TITLES = {
  header: "Header",
  footer: "Footer",
  footnotes: "Footnotes",
  endnotes: "Endnotes",
  comments: "Comments",
};
const SKIP = new Set(["w:pPr", "w:rPr", "w:tblPr", "w:tcPr", "w:sectPr", "w:sdtPr", "w:instrText", "w:delInstrText"]);
const TEXT = new Set(["w:t", "w:delText", "m:t"]);
const BREAKS = new Set(["w:br", "w:cr"]);
const INSERTED = new Set(["w:ins", "w:moveTo"]);
const DELETED = new Set(["w:del", "w:moveFrom"]);

export default {
  id: "word",
  title: "Word",
  extensions: ["docx", "docm", "dotx", "dotm"],

  matches: (file) => findMainPart(file, "w:document") !== undefined,

  *lines(file) {
    const { zip } = file;
    const main = findMainPart(file, "w:document");
    const links = relationships(zip, main);
    const stylesPart = links.find(({ type, part }) => type === "styles" && part && zip.has(part))?.part;
    const stylesRoot = stylesPart ? readOfficeTree(zip, stylesPart) : { children: [] };
    const styles = readStyles(stylesRoot);
    const formats = new WordFormats(zip, links, stylesRoot);

    const document = readOfficeTree(zip, main);
    yield* blocks(document, { zip, links, styles });
    const isLarge = zip.read(main).length > LARGEST_WITH_FORMATS;
    if (!isLarge) formats.read(child(document, "w:body") ?? document);

    const extra = links.filter(({ type, part }) => type in TITLES && part && zip.has(part));
    extra.sort((a, b) => (a.part < b.part ? -1 : 1));
    for (const { type, part } of extra) {
      const context = { zip, links: relationships(zip, part), styles };
      const root = readOfficeTree(zip, part);
      const lines = [...partLines(type, root, context)];
      if (!lines.some((line) => line.trim())) continue;
      yield "";
      yield `== ${TITLES[type]} (${part})`;
      yield* lines;
      if (type !== "comments" && !isLarge) formats.read(root);
    }
    yield* section("Formats", isLarge ? [TOO_LARGE] : formats.lines());
    yield* section("Styles", styleLines(stylesRoot));
    yield* propertyLines(zip);
    yield* listParts(zip);
  },
};

function* partLines(type, root, context) {
  if (type === "comments") {
    for (const comment of root.children) {
      if (comment.name !== "w:comment") continue;
      const { "w:id": id, "w:author": author = "" } = comment.attributes;
      yield* withLabel(say`[comment ${id}] ${author}: `, blocks(comment, context));
    }
  } else if (type in NOTES) {
    for (const note of root.children) {
      // The others are the lines that separate the notes from the page.
      if (note.name !== NOTES[type] || (note.attributes["w:type"] ?? "normal") !== "normal") continue;
      yield* withLabel(say`${noteLabel(type, note)} `, blocks(note, context));
    }
  } else yield* blocks(root, context);
}

const noteLabel = (type, { attributes }) =>
  type === "footnotes" ? say`[footnote ${attributes["w:id"]}]` : say`[endnote ${attributes["w:id"]}]`;

// Paragraphs and tables, wherever they are inside an element.
function* blocks(element, context) {
  for (const item of contents(element, SKIP)) {
    if (item.name === "w:p") yield* paragraph(item, context);
    else if (item.name === "w:tbl") yield* table(item, context);
    else yield* blocks(item, context);
  }
}

function* paragraph(element, context) {
  // Text boxes hold their own paragraphs, which go after this one. So does the text of charts.
  const boxes = [];
  let text = inline(element, context, boxes);
  if (!context.inDeletedRow && hasDeletedMark(element)) text = withDeletedMark(text);
  yield* (paragraphPrefix(element, context.styles) + text).split("\n");
  yield* boxes;
}

// Without its mark, a paragraph joins the next one, even if all its words stay.
function hasDeletedMark(element) {
  const properties = child(child(element, "w:pPr"), "w:rPr");
  return properties?.children.some(({ name }) => DELETED.has(name)) ?? false;
}

// Together with the deleted words before it, if there are any: "[-The end.¶-]".
const withDeletedMark = (text) => (text.endsWith("-]") ? `${text.slice(0, -2)}¶-]` : `${text}[-¶-]`);

function* table(element, context) {
  for (const row of rowsOf(element, "w:tr")) {
    const properties = child(row, "w:trPr");
    const isDeleted = child(properties, "w:del") !== undefined;
    const inRow = isDeleted ? { ...context, inDeletedRow: true } : context;
    const cells = [...rowsOf(row, "w:tc")].map((cell) => [...blocks(cell, inRow)].join("<br>"));
    const line = `| ${cells.join(" | ")} |`;
    if (child(properties, "w:ins")) yield `{+${line}+}`;
    else if (isDeleted) yield `[-${line}-]`;
    else yield line;
  }
}

// Rows and cells can be inside others, such as content controls, but not inside another table.
function* rowsOf(element, name) {
  for (const item of contents(element, SKIP)) {
    if (item.name === name) yield item;
    else if (item.name !== "w:tbl" && item.name !== "w:p") yield* rowsOf(item, name);
  }
}

function inline(element, context, boxes) {
  let text = "";
  for (const item of contents(element, SKIP)) {
    const { name, attributes } = item;
    if (TEXT.has(name)) text += item.children.filter((part) => typeof part === "string").join("");
    else if (name === "w:tab" || name === "w:ptab") text += "\t";
    else if (BREAKS.has(name)) text += "\n";
    else if (name === "w:noBreakHyphen") text += "\u2011";
    else if (name === "w:sym") text += `[symbol ${attributes["w:font"]} ${attributes["w:char"]}]`;
    else if (name === "w:footnoteReference") text += noteLabel("footnotes", item);
    else if (name === "w:endnoteReference") text += noteLabel("endnotes", item);
    else if (name === "w:commentReference") text += `[comment ${attributes["w:id"]}]`;
    else if (name === "w:p") boxes.push(...paragraph(item, context));
    else if (name === "w:tbl") boxes.push(...table(item, context));
    else if (INSERTED.has(name)) text += marked("{+", inline(item, context, boxes), "+}");
    else if (DELETED.has(name)) text += marked("[-", inline(item, context, boxes), "-]");
    else if (isEquation(name)) text += equation(item, (part) => inline(part, context, boxes));
    else if (name === "w:hyperlink") text += hyperlink(item, inline(item, context, boxes), context);
    else {
      if (name === "w:drawing" || name === "w:pict" || name === "w:object") {
        text += linkedParts(item, context.links);
        boxes.push(...graphicLines(context.zip, item, context.links));
      }
      text += inline(item, context, boxes);
    }
  }
  return text;
}

const marked = (start, text, end) => (text ? start + text + end : "");

function hyperlink({ attributes }, text, { links }) {
  const url = links.find(({ id }) => id === attributes["r:id"])?.url;
  return url === undefined ? text : `[${text}](${url})`;
}

function paragraphPrefix(element, styles) {
  const properties = child(element, "w:pPr");
  const style = styles.get(child(properties, "w:pStyle")?.attributes["w:val"]);
  if (style?.heading) return `${"#".repeat(style.heading)} `;
  const list = child(properties, "w:numPr");
  const number = child(list, "w:numId")?.attributes["w:val"] ?? style?.list;
  if (number === undefined || number === "0") return "";
  const level = Math.min(8, Number(child(list, "w:ilvl")?.attributes["w:val"] ?? 0) || 0);
  return `${"  ".repeat(level)}- `;
}

// For each style, the level if it is a heading and the list if it is an item of one.
function readStyles(root) {
  const styles = new Map();
  const read = root.children.filter(({ name }) => name === "w:style");
  const byId = new Map(read.map((style) => [style.attributes["w:styleId"], style]));
  for (const [id, own] of byId) {
    let heading;
    let list;
    let style = own;
    // Styles take what they do not say from the one they are based on. The limit is for loops.
    for (let step = 0; style && step < 20; step++) {
      // The name is in English in every language, unlike the id.
      heading ??= /^heading ([1-9])$/i.exec(child(style, "w:name")?.attributes["w:val"])?.[1];
      list ??= child(child(child(style, "w:pPr"), "w:numPr"), "w:numId")?.attributes["w:val"];
      style = byId.get(child(style, "w:basedOn")?.attributes["w:val"]);
    }
    styles.set(id, { heading: Number(heading ?? 0), list });
  }
  return styles;
}
