import { posix } from "node:path";
import { readXmlTree } from "./xml.js";
import { XHTML_ENTITIES } from "./xhtml-entities.js";

const PREFIXES = {
  "http://www.w3.org/1999/xhtml": "html",
  "http://www.w3.org/2000/svg": "svg",
  "http://www.w3.org/1998/Math/MathML": "math",
  "http://www.w3.org/1999/xlink": "xlink",
};

const SKIPPED = new Set([
  "head",
  "script",
  "style",
  "template",
  "rp",
  "svg:title",
  "svg:desc",
  "svg:metadata",
  "svg:style",
]);
const BLOCKS = new Set(
  `address article aside blockquote body caption center dd details dialog div dl dt fieldset figcaption figure footer
  form header hgroup html legend main menu nav ol p pre section summary table tbody tfoot thead ul svg:svg
  svg:text`.split(/\s+/),
);
const MEDIA = {
  img: "src",
  audio: "src",
  video: "src",
  source: "src",
  iframe: "src",
  embed: "src",
  object: "data",
  "svg:image": "xlink:href",
};

// The text of a page of XHTML or SVG, one line for each paragraph. `part` is its name, to find what it links to.
export function pageLines(bytes, part) {
  return linesOf(readXmlTree(bytes, PREFIXES, XHTML_ENTITIES), part);
}

function linesOf(element, part, keepSpaces = false) {
  const reader = new Reader(part, keepSpaces);
  reader.readInside(element);
  reader.endLine();
  return reader.lines;
}

class Reader {
  lines = [];
  #text = "";
  #part;
  #keepSpaces;

  constructor(part, keepSpaces) {
    this.#part = part;
    this.#keepSpaces = keepSpaces;
  }

  readInside(element) {
    for (const item of element.children) {
      if (typeof item === "string") this.#text += item;
      else this.#read(item);
    }
  }

  endLine() {
    const lines = this.#keepSpaces
      ? this.#text.replace(/^\n|\n[ \t]*$/g, "").split("\n")
      : [this.#text.replace(/[ \t\n\f]+/g, " ").replace(/^ | $/g, "")];
    if (this.#text.trim() !== "") this.lines.push(...lines);
    this.#text = "";
  }

  #read(element) {
    const name = element.name.replace(/^html:/, "");
    if (SKIPPED.has(name)) return;
    if (/^h[1-6]$/.test(name)) this.#addBlock(element, (lines) => [`${"#".repeat(name[1])} ${lines.join("<br>")}`]);
    else if (Object.hasOwn(Reader.#elements, name)) Reader.#elements[name](this, element);
    else this.#readOther(name, element);
  }

  // The elements with a way of their own to show what is inside.
  static #elements = {
    li: (reader, element) =>
      reader.#addBlock(element, (lines) => lines.map((line, index) => `${index === 0 ? "- " : "  "}${line}`)),
    dd: (reader, element) => reader.#addBlock(element, (lines) => lines.map((line) => `  ${line}`)),
    tr: (reader, element) => reader.#readRow(element),
    br: (reader) => reader.endLine(),
    hr: (reader) => {
      reader.endLine();
      reader.lines.push("---");
    },
    a: (reader, element) => reader.#readLink(element),
    "svg:a": (reader, element) => reader.#readLink(element),
    rt: (reader, element) => {
      reader.#text += "(";
      reader.readInside(element);
      reader.#text += ")";
    },
    "math:math": (reader, element) => {
      reader.#text += element.attributes.alttext || formulaText(element);
    },
  };

  #readOther(name, element) {
    const { attributes } = element;
    const target = attributes[MEDIA[name]] ?? (name === "svg:image" ? attributes.href : undefined);
    if (target !== undefined) {
      const description = attributes.alt ? `: ${attributes.alt}` : "";
      this.#text += `[${resolve(target, this.#part)}${description}]`;
    }
    if (!BLOCKS.has(name)) this.readInside(element);
    else this.#addBlock(element, (lines) => lines, this.#keepSpaces || name === "pre");
  }

  // What is inside, on its own lines. `change` says how to show them.
  #addBlock(element, change, keepSpaces = this.#keepSpaces) {
    this.endLine();
    const lines = linesOf(element, this.#part, keepSpaces);
    if (lines.length > 0) this.lines.push(...change(lines));
  }

  #readRow(row) {
    this.endLine();
    const cells = row.children.filter((item) => /^(html:)?t[dh]$/.test(item.name));
    this.lines.push(`| ${cells.map((cell) => linesOf(cell, this.#part).join("<br>")).join(" | ")} |`);
  }

  #readLink(element) {
    const target = element.attributes.href ?? element.attributes["xlink:href"];
    if (target === undefined) return this.readInside(element);
    const [before, count] = [this.#text, this.lines.length];
    this.readInside(element);
    if (this.lines.length === count) this.#text = `${before}[${this.#text.slice(before.length)}](${target})`;
    else {
      // The link has whole paragraphs inside.
      this.endLine();
      this.lines.push(`(${target})`);
    }
  }
}

const formulaText = ({ children }) =>
  children
    .map((item) => {
      if (typeof item === "string") return item.trim();
      return /^math:annotation/.test(item.name) ? "" : formulaText(item);
    })
    .join("");

// The name of the part that a link goes to, or the address if it is somewhere else.
export function resolve(target, from) {
  if (/^data:/i.test(target)) return target.replace(/[,;][^]*/, "");
  if (/^([a-z][\w+.-]*:|\/\/)/i.test(target)) return target;
  let path = target.replace(/[?#][^]*/, "");
  try {
    path = decodeURIComponent(path);
  } catch {
    // It is not encoded.
  }
  return posix.join(posix.dirname(from), path);
}
