import { equation, isEquation } from "../src/equations.js";
import { LARGEST_WITH_FORMATS, TOO_LARGE } from "../src/formatting.js";
import { graphicLines } from "../src/graphics.js";
import { withPlace } from "../src/links.js";
import { withMerged } from "../src/merged-cells.js";
import {
  checkBox,
  child,
  contents,
  descendants,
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
import { shownFields } from "../src/word-fields.js";
import { WordFormats } from "../src/word-formats.js";
import { styleLines, stylesIn } from "../src/word-styles.js";
import { readTable } from "../src/word-tables.js";

// Notes and comments go without their number, so a new one does not change the rest.
const NOTES = {
  footnotes: { name: "w:footnote", mark: "w:footnoteReference", label: say`[footnote]` },
  endnotes: { name: "w:endnote", mark: "w:endnoteReference", label: say`[endnote]` },
  comments: { name: "w:comment", mark: "w:commentReference", label: say`[comment]` },
};
const MARKS = new Map(Object.values(NOTES).map(({ mark, label }) => [mark, label]));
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
const INSERTED_SIGNS = ["{+", "+}"];
const DELETED_SIGNS = ["[-", "-]"];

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

    const roots = [document];
    const extra = links.filter(({ type, part }) => type in TITLES && part && zip.has(part));
    extra.sort((a, b) => (a.part < b.part ? -1 : 1));
    for (const { type, part } of extra) {
      const context = { zip, links: relationships(zip, part), styles };
      const root = readOfficeTree(zip, part);
      roots.push(root);
      const lines = [...partLines(type, root, context, document)];
      if (!lines.some((line) => line.trim())) continue;
      yield "";
      yield `== ${TITLES[type]} (${part})`;
      yield* lines;
      if (type !== "comments" && !isLarge) formats.read(root);
    }
    yield* section("Formats", isLarge ? [TOO_LARGE] : formats.lines());
    yield* section("Styles", styleLines(stylesRoot, isTemplate(zip) ? undefined : stylesIn(roots)));
    yield* propertyLines(zip);
    yield* listOfficeParts(zip);
  },
};

// The styles of a template are for the documents that somebody makes with it.
const isTemplate = (zip) =>
  zip.has("[Content_Types].xml") && /template\.(main|macroEnabledTemplate)/.test(zip.read("[Content_Types].xml"));

function* partLines(type, root, context, document) {
  if (!(type in NOTES)) {
    yield* blocks(root, context);
    return;
  }
  const { name, mark, label } = NOTES[type];
  // The others are the lines that separate the notes from the page.
  const isNote = (item) => item.name === name && (item.attributes["w:type"] ?? "normal") === "normal";
  for (const note of inOrderOf(document, mark, root.children.filter(isNote))) {
    const start = type === "comments" ? say`${label} ${note.attributes["w:author"] ?? ""}: ` : say`${label} `;
    yield* withLabel(start, blocks(note, context));
  }
}

// The notes in the order of their marks in the text, which tells whose they are. The file can have them in another one.
function inOrderOf(document, mark, notes) {
  const marks = [...descendants(document)].filter(({ name }) => name === mark);
  const ids = [...new Set(marks.map(({ attributes }) => attributes["w:id"]))];
  const places = new Map(ids.map((id, index) => [id, index]));
  const placeOf = ({ attributes }) => places.get(attributes["w:id"]) ?? places.size;
  return notes.toSorted((a, b) => placeOf(a) - placeOf(b));
}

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
  let text = inline(element, { ...context, fields: shownFields(element) }, boxes);
  const signs = signsOfMark(element);
  // A whole row that is new or deleted says it once.
  if (signs && signs !== context.signsOfRow) text = withMark(text, signs);
  yield* (paragraphPrefix(element, context.styles) + text).split("\n");
  yield* boxes;
}

// The signs for the mark that ends a paragraph, if it changed. A new one cuts a paragraph in two, and without its mark a
// paragraph joins the next one, even if all the words stay.
function signsOfMark(element) {
  const changes = child(child(element, "w:pPr"), "w:rPr")?.children ?? [];
  // One that somebody inserted and somebody else deleted has both.
  if (changes.some(({ name }) => DELETED.has(name))) return DELETED_SIGNS;
  return changes.some(({ name }) => INSERTED.has(name)) ? INSERTED_SIGNS : undefined;
}

// Together with the words before it, if they changed in the same way: "[-The end.¶-]".
const withMark = (text, [start, end]) =>
  text.endsWith(end) ? `${text.slice(0, -end.length)}¶${end}` : `${text}${start}¶${end}`;

function* table(element, context) {
  for (const { properties, cells } of readTable(element)) {
    const signs = signsOfRow(properties);
    const inRow = { ...context, signsOfRow: signs };
    const texts = cells.map(({ element, merged }) => withMerged(merged, cellText(element, inRow)));
    const line = `| ${texts.join(" | ")} |`;
    yield signs ? marked(line, signs) : line;
  }
}

function signsOfRow(properties) {
  if (child(properties, "w:ins")) return INSERTED_SIGNS;
  return child(properties, "w:del") ? DELETED_SIGNS : undefined;
}

const cellText = (element, context) => [...blocks(element, context)].join("<br>");

function inline(element, context, boxes) {
  let text = "";
  for (const item of contents(element, SKIP)) {
    const { name, attributes } = item;
    text += context.fields?.before.get(item) ?? "";
    if (TEXT.has(name))
      text += context.fields?.instead.get(item) ?? item.children.filter((part) => typeof part === "string").join("");
    else if (name === "w:tab" || name === "w:ptab") text += "\t";
    else if (BREAKS.has(name)) text += "\n";
    else if (name === "w:noBreakHyphen") text += "\u2011";
    else if (name === "w:sym") text += `[symbol ${attributes["w:font"]} ${attributes["w:char"]}]`;
    else if (name === "w:ffData") text += formField(item);
    else if (MARKS.has(name)) text += MARKS.get(name);
    else if (name === "w:p") boxes.push(...paragraph(item, context));
    else if (name === "w:tbl") boxes.push(...table(item, context));
    else if (INSERTED.has(name)) text += marked(inline(item, context, boxes), INSERTED_SIGNS);
    else if (DELETED.has(name)) text += marked(inline(item, context, boxes), DELETED_SIGNS);
    else if (isEquation(name)) text += equation(item, (part) => inline(part, context, boxes));
    else if (name === "w:hyperlink") text += hyperlink(item, inline(item, context, boxes), context);
    else {
      if (name === "w:drawing" || name === "w:pict" || name === "w:object") {
        text += linkedParts(context.zip, item, context.links);
        boxes.push(...graphicLines(context.zip, item, context.links));
      }
      text += inline(item, context, boxes);
    }
    text += context.fields?.after.get(item) ?? "";
  }
  return text;
}

// The check boxes and lists of old forms. The document only has what somebody chose, and not as text.
function formField(element) {
  const valueOf = (item) => item?.attributes["w:val"];
  const box = child(element, "w:checkBox");
  if (box) {
    const state = child(box, "w:checked") ?? child(box, "w:default");
    return checkBox(state !== undefined && !["0", "false", "off"].includes(valueOf(state)));
  }
  const list = child(element, "w:ddList");
  const chosen = Number(valueOf(child(list, "w:result") ?? child(list, "w:default")) ?? 0);
  return valueOf(list?.children.filter(({ name }) => name === "w:listEntry")[chosen]) ?? "";
}

const marked = (text, [start, end]) => (text ? start + text + end : "");

function hyperlink({ attributes }, text, { links }) {
  const url = links.find(({ id }) => id === attributes["r:id"])?.url;
  return url === undefined ? text : `[${text}](${withPlace(url, attributes["w:anchor"])})`;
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
