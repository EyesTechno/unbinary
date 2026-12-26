import { sha256 } from "../src/checksum.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { section } from "../src/office.js";
import { Pdf } from "../src/pdf-objects.js";
import { PageReader, plainText } from "../src/pdf-text.js";
import { Name, Stream, Text } from "../src/pdf-values.js";
import { say } from "../src/phrase.js";

// The bits that say what people can not do without another password.
const ALLOWED = [[4, "print"], [8, "change"], [16, "copy"], [32, "comment"]];
// What programs write on every save.
const CHANGING = new Set(["CreationDate", "ModDate", "Producer", "Creator", "Trapped"]);
const COMMENTS = new Set([
  "Text", "FreeText", "Highlight", "Underline", "Squiggly", "StrikeOut", "Stamp", "Caret", "Ink", "Line", "Square", "Circle", "Polygon",
  "PolyLine", "FileAttachment",
]);
// Fields that are a password, and buttons, which have no value.
const [PASSWORD, BUTTON] = [1 << 13, 1 << 16];

export default {
  id: "pdf",
  title: "PDF",
  extensions: ["pdf"],

  // Some have something before the start.
  matches: ({ bytes }) => bytes.subarray(0, 1024).includes("%PDF-"),

  *lines({ bytes }) {
    const pdf = new Pdf(bytes);
    const pages = pagesOf(pdf);
    const reader = new PageReader(pdf);
    const parts = [];
    let isFirst = true;
    for (const page of pages) {
      if (!isFirst) yield "";
      isFirst = false;
      yield "== Page";
      const { lines, images, content, unknown, isDamaged } = reader.read(page);
      yield* lines;
      if (unknown > 0) yield `(the file does not say what ${unknown} of the letters are)`;
      if (isDamaged) yield "(a part of this page is damaged)";
      for (const image of images) yield say`[image ${pdf.find(image, "Width")} x ${pdf.find(image, "Height")}] ${describe(image.data)}`;
      yield* extras(pdf, page.page);
      parts.push(`${sizeOf(pdf, page)}, content ${describe(content)}`);
    }
    yield* section("Bookmarks", bookmarks(pdf));
    yield* section("Attachments", attachments(pdf, pages));
    yield* section("Properties", properties(pdf));
    yield* section("Pages", parts);
  },
};

const describe = (bytes) => `${bytes.length} bytes ${sha256(bytes).slice(0, 16)}`;
const oneLine = (text) => text.trim().replace(/\s*[\r\n]\s*/g, "<br>");

// The pages in order. What a page does not say can be in the groups that it is in.
function pagesOf(pdf) {
  const pages = [];
  const seen = new Set();
  const pending = [{ value: pdf.find(pdf.trailer, "Root", "Pages") }];
  while (pending.length > 0) {
    const { value, resources, box, rotation } = pending.pop();
    const page = pdf.get(value);
    if (!(page instanceof Map) || seen.has(page)) continue;
    seen.add(page);
    const own = {
      resources: pdf.find(page, "Resources") ?? resources,
      box: pdf.find(page, "MediaBox") ?? box,
      rotation: pdf.find(page, "Rotate") ?? rotation,
    };
    const kids = pdf.find(page, "Kids");
    if (Array.isArray(kids) && pdf.find(page, "Type")?.name !== "Page") {
      for (const kid of kids.toReversed()) pending.push({ value: kid, ...own });
    } else pages.push({ page, ...own });
    if (pages.length > LIMITS.zipEntries) throw new Unreadable(`it has more than ${LIMITS.zipEntries} pages`);
  }
  return pages;
}

function sizeOf(pdf, { box, rotation }) {
  const [left, bottom, right, top] = pdf.list(box);
  const round = (value) => Number(Math.abs(value).toFixed(2));
  const size = Number.isFinite(top - bottom + right - left) ? `${round(right - left)} x ${round(top - bottom)}` : "without a size";
  return rotation ? `${size} turned ${rotation}` : size;
}

// Links, fields and comments go over the page, and their text is not in it.
function extras(pdf, page) {
  // Each one once.
  const lines = new Map();
  const add = (line) => lines.has(String(line)) || lines.set(String(line), line);
  for (const item of pdf.list(page, "Annots")) {
    const kind = pdf.find(item, "Subtype")?.name;
    const text = oneLine(plainText(pdf.find(item, "Contents")));
    if (kind === "Widget") {
      const line = fieldLine(pdf, item);
      if (line) add(line);
    } else if (kind === "Link") {
      const url = pdf.find(item, "A", "URI");
      if (url instanceof Text) add(say`[link] ${oneLine(plainText(url))}`);
    } else if (COMMENTS.has(kind) && text) {
      const author = oneLine(plainText(pdf.find(item, "T")));
      add(say`[comment] ${author ? `${author}: ` : ""}${text}`);
    }
  }
  return lines.values();
}

// A field can be in groups, which have a part of its name and what it does not say.
function fieldLine(pdf, item) {
  const names = [];
  const found = {};
  for (let field = item, step = 0; field instanceof Map && step < 20; field = pdf.find(field, "Parent"), step++) {
    const name = pdf.find(field, "T");
    if (name instanceof Text) names.unshift(plainText(name));
    for (const key of ["FT", "Ff", "V"]) found[key] ??= pdf.find(field, key);
  }
  if (names.length === 0) return undefined;
  const kind = found.FT?.name;
  const label = say`[field ${oneLine(names.join("."))}]`;
  if (kind === "Btn" && found.Ff & BUTTON) return undefined;
  if (kind === "Tx" && found.Ff & PASSWORD) return say`${label} (a password)`;
  if (kind === "Sig") return found.V ? withValue(say`${label} (signed)`, oneLine(plainText(pdf.find(found.V, "Name")))) : say`${label} (not signed)`;
  return withValue(label, valueOf(pdf, found.V));
}

const withValue = (label, value) => (value.trim() ? say`${label} ${value.trimEnd()}` : label);

function valueOf(pdf, value) {
  if (Array.isArray(value)) return pdf.list(value).map((item) => valueOf(pdf, item)).join(", ");
  // Names are in UTF-8.
  if (value instanceof Name) return oneLine(Buffer.from(value.name, "latin1").toString());
  if (value instanceof Stream) return oneLine(plainText(new Text(pdf.unpack(value) ?? Buffer.alloc(0))));
  return oneLine(plainText(value));
}

// Each one is linked to the next, and to the first of the ones inside it.
function bookmarks(pdf) {
  const lines = [];
  const seen = new Set();
  const pending = [{ item: pdf.find(pdf.trailer, "Root", "Outlines", "First"), depth: 0 }];
  while (pending.length > 0) {
    const { item, depth } = pending.pop();
    if (!(item instanceof Map) || seen.has(item)) continue;
    seen.add(item);
    lines.push(`${"  ".repeat(Math.min(depth, 20))}- ${oneLine(plainText(pdf.find(item, "Title")))}`);
    pending.push({ item: pdf.find(item, "Next"), depth }, { item: pdf.find(item, "First"), depth: depth + 1 });
  }
  return lines;
}

function attachments(pdf, pages) {
  const lines = [];
  const seen = new Set();
  const pending = [pdf.find(pdf.trailer, "Root", "Names", "EmbeddedFiles")];
  while (pending.length > 0) {
    const group = pending.pop();
    if (!(group instanceof Map) || seen.has(group)) continue;
    seen.add(group);
    pending.push(...pdf.list(group, "Kids").toReversed());
    const names = pdf.list(group, "Names");
    for (let index = 1; index < names.length; index += 2) lines.push(fileLine(pdf, names[index]));
  }
  for (const { page } of pages) {
    for (const item of pdf.list(page, "Annots")) if (pdf.find(item, "Subtype")?.name === "FileAttachment") lines.push(fileLine(pdf, pdf.find(item, "FS")));
  }
  return lines;
}

function fileLine(pdf, file) {
  const name = oneLine(plainText(pdf.find(file, "UF") ?? pdf.find(file, "F"))) || "(without a name)";
  const stream = pdf.find(file, "EF", "F") ?? pdf.find(file, "EF", "UF");
  const content = stream instanceof Stream ? pdf.unpack(stream) : undefined;
  return content ? `${name} ${describe(content)}` : `${name} (its content is not in the file)`;
}

function properties(pdf) {
  const lines = [];
  const info = pdf.find(pdf.trailer, "Info");
  for (const [key, value] of info instanceof Map ? info : []) {
    const text = oneLine(plainText(pdf.get(value)));
    if (!CHANGING.has(key) && text) lines.push(`${key}: ${text}`);
  }
  // Programs write them in any order.
  lines.sort();
  const { permissions } = pdf;
  const denied = permissions === undefined ? [] : ALLOWED.filter(([bit]) => (permissions & bit) === 0).map(([, action]) => action);
  if (denied.length > 0) lines.push(`Not allowed: ${denied.join(", ")}`);
  return lines;
}
