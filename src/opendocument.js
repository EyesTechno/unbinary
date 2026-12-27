import { Unreadable } from "./limits.js";
import { withMerged } from "./merged-cells.js";
import { checkBox, child, isZip, showProperties, withLabel } from "./office.js";
import { readTable } from "./opendocument-tables.js";
import { isPageNumber, PAGE_NUMBER, withoutPageNumber } from "./page-numbers.js";
import { shortName } from "./parts.js";
import { say } from "./phrase.js";
import { readXml, readXmlParts, readXmlTree } from "./xml.js";

const names = ["office", "text", "table", "style", "meta", "chart"];
const PREFIXES = {
  ...Object.fromEntries(names.map((name) => [`urn:oasis:names:tc:opendocument:xmlns:${name}:1.0`, name])),
  "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0": "draw",
  "urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0": "svg",
  "urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0": "fo",
  "urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0": "calcext",
  "urn:oasis:names:tc:opendocument:xmlns:presentation:1.0": "presentation",
  "http://openoffice.org/2009/office": "officeooo",
  "http://www.w3.org/1999/xlink": "xlink",
  "http://purl.org/dc/elements/1.1/": "dc",
  "urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0": "loext",
  "urn:openoffice:names:experimental:ooxml-odf-interop:xmlns:field:1.0": "field",
  // The ones of OpenOffice 1, from before OpenDocument.
  ...Object.fromEntries(names.map((name) => [`http://openoffice.org/2000/${name}`, name])),
  "http://openoffice.org/2000/drawing": "draw",
};
// The files of OpenOffice 1 have a DOCTYPE. It goes unread, and no name of a character comes from it.
const NO_ENTITIES = {};

const SKIP = new Set([
  "dc:creator",
  "dc:date",
  "office:binary-data",
  "office:event-listeners",
  "office:forms",
  "svg:desc",
  "svg:title",
  "text:alphabetical-index-source",
  "text:bibliography-source",
  "text:illustration-index-source",
  "text:note-citation",
  "text:object-index-source",
  "text:ruby-text",
  "text:script",
  "text:table-index-source",
  "text:table-of-content-source",
  "text:tracked-changes",
  "text:user-index-source",
]);
// The fields that change on their own, with the text to show for them.
export const PAGE_FIELDS = { "text:page-number": PAGE_NUMBER, "text:page-count": PAGE_NUMBER };
const REFERENCES = new Set(["text:bookmark-ref", "text:reference-ref", "text:sequence-ref", "text:note-ref"]);
const PARAGRAPHS = new Set(["text:p", "text:h"]);
const SYMBOLS = { "text:tab": "\t", "text:line-break": "\n" };
const MOST_SPACES = 100_000;
const EMBEDDED = new Set(["draw:image", "draw:object", "draw:object-ole", "draw:plugin"]);

export const readTree = (zip, part) => readXmlTree(zip.read(part), PREFIXES, NO_ENTITIES);
export const readParts = (zip, part, whole) => readXmlParts(zip.read(part), PREFIXES, whole, NO_ENTITIES);

// If the document is of this kind, such as "office:text".
export function hasBody(file, kind) {
  if (!isZip(file)) return false;
  const { zip } = file;
  if (!zip.has("content.xml")) return false;
  let inBody = false;
  let first = true;
  for (const { open, attributes } of readXml(zip.read("content.xml"), PREFIXES, NO_ENTITIES)) {
    if (first && open !== "office:document-content" && open !== "office:document") return false;
    // OpenOffice 1 says it here, and its body has the sheets without anything around them. Its other documents have
    // lists and images of their own, which are not read.
    const oldKind = first && attributes["office:class"];
    if (oldKind) return oldKind === "spreadsheet" && kind === "office:spreadsheet";
    first = false;
    if (open && inBody) return open === kind;
    if (open === "office:body") inBody = true;
  }
  return false;
}

// The headers and footers of each kind of page.
export function* pageLines(zip) {
  if (!zip.has("styles.xml")) return;
  for (const page of child(readTree(zip, "styles.xml"), "office:master-styles")?.children ?? []) {
    if (page.name !== "style:master-page") continue;
    for (const item of page.children) {
      const [, kind, which = ""] = /^style:(header|footer)(-left|-first)?$/.exec(item.name) ?? [];
      if (!kind || item.attributes["style:display"] === "false") continue;
      const lines = [...new Reader(item, { zip }).blocks(item)];
      if (!lines.some((line) => line.trim())) continue;
      yield "";
      const title = kind === "header" ? "Header" : "Footer";
      yield `== ${title} (${page.attributes["style:name"]}${which.replace("-", ", ")})`;
      yield* lines;
    }
  }
}

// Without the ones that change on their own, such as dates, counts and the last user.
const PROPERTIES = {
  "dc:title": "Title",
  "dc:subject": "Subject",
  "meta:initial-creator": "Author",
  "meta:keyword": "Keyword",
  "dc:description": "Description",
  "dc:language": "Language",
};

// What the document says about itself, and the properties that its author added.
export function* propertyLines(zip) {
  if (!zip.has("meta.xml")) return;
  yield* showProperties(PROPERTIES, () => {
    const items = child(readTree(zip, "meta.xml"), "office:meta")?.children ?? [];
    return items.map((item) =>
      item.name === "meta:user-defined" ? { ...item, custom: item.attributes["meta:name"] ?? "" } : item,
    );
  });
}

// The check boxes and lists of forms that come from Word. The document only has what somebody chose, and not as text.
function formField({ attributes, children }) {
  const valuesOf = (wanted) =>
    children
      .filter((item) => item.attributes?.["field:name"] === wanted)
      .map((item) => item.attributes["field:value"] ?? "");
  const type = attributes["field:type"] ?? "";
  if (type.endsWith(".FORMCHECKBOX")) return checkBox(valuesOf("Checkbox_Checked")[0] === "true");
  if (!type.endsWith(".FORMDROPDOWN")) return undefined;
  return valuesOf("Dropdown_ListEntry")[Number(valuesOf("Dropdown_Selected")[0] ?? 0)] ?? "";
}

// If nobody sees a section, always or because of what its condition gave the last time.
function isHidden({ name, attributes }) {
  if (name !== "text:section") return false;
  const display = attributes["text:display"];
  return display === "none" || (display === "condition" && attributes["text:is-hidden"] === "true");
}

// Reads the text inside an element, such as the body of a document or a cell.
export class Reader {
  #deleted = new Map();
  #inserted = new Set();
  // The insertions around the note, the box or the cell that is being read.
  #insertedAround = new Set();
  #kinds = new Map();
  // If a space here would be ignored, because it is at the start or after another one.
  #ignoreSpace = true;
  #isInHidden = false;
  #isInIndex = false;
  #fields;
  #zip;

  // `fields` has the text to show for the ones that change on their own, such as { "text:date": "[date]" }. `zip` is
  // the file, for the checksums of its pictures.
  constructor(body, { fields = PAGE_FIELDS, zip } = {}) {
    this.#fields = fields;
    this.#zip = zip;
    for (const region of child(body, "text:tracked-changes")?.children ?? []) {
      if (region.name !== "text:changed-region") continue;
      const id = region.attributes["xml:id"] ?? region.attributes["text:id"];
      const change = region.children.find(({ name }) => name);
      this.#kinds.set(id, change?.name);
      if (change?.name === "text:deletion") this.#deleted.set(id, change);
    }
  }

  // Paragraphs, lists and tables, in order.
  *blocks(element, level = 0) {
    for (const item of element.children) {
      const { name } = item;
      if (!name || SKIP.has(name)) continue;
      if (name === "text:h") {
        const depth = Math.min(9, Math.max(1, Number(item.attributes["text:outline-level"]) || 1));
        yield* this.#paragraph(item, `${"#".repeat(depth)} `);
      } else if (name === "text:p") yield* this.#paragraph(item);
      else if (name === "text:list") yield* this.#list(item, level);
      else if (name === "text:numbered-paragraph") {
        const depth = Math.min(10, Number(item.attributes["text:level"]) || 1);
        yield* withLabel(`${"  ".repeat(depth - 1)}- `, this.blocks(item));
      } else if (name === "table:table") yield* this.#table(item);
      else if (name.startsWith("draw:") || name.startsWith("text:change")) {
        const boxes = [];
        const text = this.#inline([item], boxes);
        if (text) yield* text.split("\n");
        yield* boxes;
      } else if (isHidden(item) && !this.#isInHidden) yield* this.#hiddenSection(item);
      else if (name === "text:index-body") yield* this.#index(item);
      else yield* this.blocks(item, level);
    }
  }

  // Every line says it, because in a diff the start of the section can be far away.
  *#hiddenSection(section) {
    this.#isInHidden = true;
    for (const line of this.blocks(section)) yield line.trim() ? say`[hidden] ${line}` : line;
    this.#isInHidden = false;
  }

  // A table of contents, or another list with the pages where things are.
  *#index(body) {
    this.#isInIndex = true;
    yield* this.blocks(body);
    this.#isInIndex = false;
  }

  *#list(list, level) {
    for (const item of list.children) {
      if (item.name !== "text:list-item" && item.name !== "text:list-header") continue;
      let first = item.name === "text:list-item";
      for (const block of item.children) {
        if (!block.name || SKIP.has(block.name)) continue;
        if (block.name === "text:list") yield* this.#list(block, level + 1);
        // Some programs put the headings with a number inside lists.
        else if (block.name === "text:h") yield* this.blocks({ children: [block] });
        else {
          const indent = "  ".repeat(level);
          for (const line of this.blocks({ children: [block] }, level + 1)) {
            yield `${indent}${first ? "- " : "  "}${line}`;
            first = false;
          }
        }
        first = false;
      }
    }
  }

  *#table(table) {
    for (const { cells, times, note } of readTable(table)) {
      // A cell that is repeated is only read once.
      const texts = new Map();
      for (const { element } of cells) {
        if (!texts.has(element)) texts.set(element, this.#enclosed(() => [...this.blocks(element)]).join("<br>"));
      }
      const shown = cells.map((cell) => withMerged(cell.merged, texts.get(cell.element)) + cell.note);
      for (let index = 0; index < times; index++) yield `| ${shown.join(" | ")} |${note}`;
    }
  }

  *#paragraph(element, prefix = "") {
    // Text boxes hold their own paragraphs, which go after this one.
    const boxes = [];
    const text = prefix + this.#inside(() => this.#inline(element.children, boxes, true));
    yield* (this.#isInIndex ? withoutPageNumber(text) : text).split("\n");
    yield* boxes;
  }

  // Reads what has its own paragraphs inside others. If somebody inserted all of it, the marks of these say nothing.
  #enclosed(read) {
    const around = this.#insertedAround;
    this.#insertedAround = new Set(this.#inserted);
    const result = this.#inside(read);
    this.#insertedAround = around;
    return result;
  }

  // If an insertion goes on after a paragraph, its mark is new too.
  #isMarkInserted() {
    return [...this.#inserted].some((id) => !this.#insertedAround.has(id));
  }

  // For the spaces, a paragraph starts again even if it is inside another.
  #inside(read) {
    const before = this.#ignoreSpace;
    this.#ignoreSpace = true;
    const result = read();
    this.#ignoreSpace = before;
    return result;
  }

  #inline(items, boxes, isParagraph = false) {
    const pieces = [];
    const add = (text, inserted = this.#inserted.size > 0) => {
      if (!text) return;
      if (pieces.at(-1)?.inserted === inserted) pieces.at(-1).text += text;
      else pieces.push({ text, inserted });
    };
    const read = (list) => {
      for (const item of list) {
        if (typeof item === "string") add(this.#text(item));
        else if (!SKIP.has(item.name)) this.#piece(item, boxes, add, read);
      }
    };
    read(items);
    if (isParagraph && this.#isMarkInserted()) add("¶");
    return pieces.map(({ text, inserted }) => (inserted ? `{+${text}+}` : text)).join("");
  }

  #piece(item, boxes, add, read) {
    const { name, attributes, children } = item;
    const change = attributes["text:change-id"];
    const text = this.#ownText(item);
    if (text !== undefined) {
      add(text);
      this.#ignoreSpace = false;
    } else if (name === "text:change-start") {
      if (this.#kinds.get(change) === "text:insertion") this.#inserted.add(change);
    } else if (name === "text:change-end") this.#inserted.delete(change);
    else if (name === "text:change") add(this.#deletion(change), false);
    else if (name === "text:a" || name === "draw:a") {
      const url = attributes["xlink:href"] ?? "";
      // The others go to a place in the same document.
      if (url === "" || url.startsWith("#")) read(children);
      else {
        const link = this.#inline(children, boxes);
        if (link) add(`[${link}](${url})`, false);
      }
    } else if (name === "draw:frame") {
      // Each one is the same content, for programs that cannot show the one before.
      const content = children.find((part) => part.name?.startsWith("draw:") || part.name === "table:table");
      if (content) read([content]);
    } else if (PARAGRAPHS.has(name) || name === "text:list" || name === "table:table" || isHidden(item)) {
      const lines = this.#enclosed(() => [...this.blocks({ children: [item] })]);
      // Every shape has a paragraph, even if nobody wrote in it.
      if (lines.some((line) => line.trim())) boxes.push(...lines);
    } else {
      if (EMBEDDED.has(name) && attributes["xlink:href"]) {
        const part = attributes["xlink:href"].replace(/^\.\//, "");
        add(`[${this.#zip ? shortName(this.#zip, part) : part}]`);
        this.#ignoreSpace = false;
      }
      // The rest of a drawing is only shapes and the text in them.
      read(name.startsWith("draw:") ? children.filter((part) => part.name) : children);
    }
  }

  // The text of what has one of its own, such as a tab, a field or a note. The spaces in it are always shown.
  #ownText(item) {
    const { name, attributes } = item;
    if (Object.hasOwn(SYMBOLS, name)) return SYMBOLS[name];
    if (Object.hasOwn(this.#fields, name) && attributes["text:fixed"] !== "true") return this.#fields[name];
    const isPage = REFERENCES.has(name) && attributes["text:reference-format"] === "page";
    if (isPage && isPageNumber(item.children.join(""))) return PAGE_NUMBER;
    if (name === "text:s") {
      const count = Math.floor(Number(attributes["text:c"] ?? 1)) || 0;
      if (count > MOST_SPACES) throw new Unreadable("it has too much text");
      return " ".repeat(Math.max(0, count));
    }
    if (name === "text:note") {
      const kind = attributes["text:note-class"] === "endnote" ? "endnote" : "footnote";
      return `[${kind}: ${this.#joined(item)}]`;
    }
    if (name === "office:annotation") {
      const author = child(item, "dc:creator")?.children.join("") ?? "";
      return `[comment ${author}: ${this.#joined(item)}]`;
    }
    if (name === "field:fieldmark") return formField(item);
    return undefined;
  }

  #joined(element) {
    return this.#enclosed(() => [...this.blocks(element)].join("<br>"));
  }

  // The text is not here, but at the start of the document.
  #deletion(id) {
    const change = this.#deleted.get(id);
    if (!change) return "";
    this.#deleted.delete(id);
    const inserted = this.#inserted;
    this.#inserted = new Set();
    const lines = this.#inside(() => this.#deletedLines(change));
    this.#inserted = inserted;
    return lines.map((line) => (line ? `[-${line}-]` : "")).join("\n");
  }

  // Between two paragraphs, the mark of the first one is deleted too. With nothing else, they are empty.
  #deletedLines({ children }) {
    const items = children.filter(({ name }) => name && name !== "office:change-info");
    return items.flatMap((item, index) => {
      const lines = [...this.blocks({ children: [item] })];
      if (PARAGRAPHS.has(item.name) && index < items.length - 1) lines[lines.length - 1] += "¶";
      return lines;
    });
  }

  #text(raw) {
    let text = raw.replace(/[ \t\n\r]+/g, " ");
    if (this.#ignoreSpace) text = text.replace(/^ /, "");
    if (text) this.#ignoreSpace = text.endsWith(" ");
    return text;
  }
}
