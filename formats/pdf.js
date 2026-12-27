import { checksum } from "../src/checksum.js";
import { LIMITS, Unreadable } from "../src/limits.js";
import { section } from "../src/office.js";
import { Pdf } from "../src/pdf-objects.js";
import { PageReader } from "../src/pdf-page.js";
import { plainText } from "../src/pdf-plain-text.js";
import { Name, Stream, Text } from "../src/pdf-values.js";
import { say } from "../src/phrase.js";

// The bits that say what people can not do without another password.
const ALLOWED = [
  [4, "print"],
  [8, "change"],
  [16, "copy"],
  [32, "comment"],
];
// What programs write on every save.
const CHANGING = new Set(["CreationDate", "ModDate", "Producer", "Creator", "Trapped"]);
const COMMENTS = new Set([
  "Text",
  "FreeText",
  "Highlight",
  "Underline",
  "Squiggly",
  "StrikeOut",
  "Stamp",
  "Caret",
  "Ink",
  "Line",
  "Square",
  "Circle",
  "Polygon",
  "PolyLine",
  "FileAttachment",
]);
// What some editors of Markdown write on each title, such as "af://n146". It goes nowhere, and a new title changes the
// number in all the ones after it.
const TITLE_LINK = /^af:\/\/n\d+$/;
// Fields that are a password, and buttons, which have no value.
const PASSWORD = 1 << 13;
const BUTTON = 1 << 16;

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
    for (const [index, page] of pages.entries()) {
      if (index > 0) yield "";
      yield "== Page";
      const { lines, images, content, unknown, isDamaged } = reader.read(page);
      yield* lines;
      if (unknown > 0) yield `(the file does not say what ${unknown} of the letters are)`;
      if (isDamaged) yield "(a part of this page is damaged)";
      for (const image of images) yield imageLine(pdf, image);
      yield* extras(pdf, page.page);
      parts.push(`${sizeOf(pdf, page)}, content ${checksum(content)}`);
    }
    yield* section("Bookmarks", bookmarks(pdf));
    yield* section("Attachments", attachments(pdf, pages));
    yield* section("Properties", properties(pdf));
    yield* section("Pages", parts);
  },
};

const imageLine = (pdf, image) =>
  say`[image ${pdf.find(image, "Width")} x ${pdf.find(image, "Height")}] ${checksum(image.data)}`;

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
  const isKnown = Number.isFinite(top - bottom + right - left);
  const size = isKnown ? `${round(right - left)} x ${round(top - bottom)}` : "without a size";
  return rotation ? `${size} turned ${rotation}` : size;
}

// Links, fields and comments go over the page, and their text is not in it.
function extras(pdf, page) {
  // Each one once.
  const lines = new Map();
  for (const item of pdf.list(page, "Annots")) {
    const line = extraLine(pdf, item);
    if (line && !lines.has(String(line))) lines.set(String(line), line);
  }
  return lines.values();
}

function extraLine(pdf, item) {
  const kind = pdf.find(item, "Subtype")?.name;
  if (kind === "Widget") return fieldLine(pdf, item);
  if (kind === "Link") {
    const url = pdf.find(item, "A", "URI");
    if (!(url instanceof Text)) return undefined;
    const address = oneLine(plainText(url));
    return TITLE_LINK.test(address) ? undefined : say`[link] ${address}`;
  }
  const text = oneLine(plainText(pdf.find(item, "Contents")));
  if (!COMMENTS.has(kind) || !text) return undefined;
  const author = oneLine(plainText(pdf.find(item, "T")));
  return say`[comment] ${author ? `${author}: ` : ""}${text}`;
}

// A field can be in groups, which have a part of its name and what it does not say.
function fieldLine(pdf, item) {
  const names = [];
  const found = {};
  let field = item;
  for (let step = 0; field instanceof Map && step < MOST_GROUPS; step++) {
    const name = pdf.find(field, "T");
    if (name instanceof Text) names.unshift(plainText(name));
    for (const key of ["FT", "Ff", "V"]) found[key] ??= pdf.find(field, key);
    field = pdf.find(field, "Parent");
  }
  if (names.length === 0) return undefined;
  const { FT: type, Ff: flags, V: value } = found;
  const label = say`[field ${oneLine(names.join("."))}]`;
  if (type?.name === "Btn" && flags & BUTTON) return undefined;
  if (type?.name === "Tx" && flags & PASSWORD) return say`${label} (a password)`;
  if (type?.name !== "Sig") return withValue(label, valueOf(pdf, value));
  if (!value) return say`${label} (not signed)`;
  return withValue(say`${label} (signed)`, oneLine(plainText(pdf.find(value, "Name"))));
}

// The limit is for groups that are inside themselves.
const MOST_GROUPS = 20;

const withValue = (label, value) => (value.trim() ? say`${label} ${value.trimEnd()}` : label);

function valueOf(pdf, value) {
  if (Array.isArray(value))
    return pdf
      .list(value)
      .map((item) => valueOf(pdf, item))
      .join(", ");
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
    // The last one goes first.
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
    for (const item of pdf.list(page, "Annots")) {
      if (pdf.find(item, "Subtype")?.name === "FileAttachment") lines.push(fileLine(pdf, pdf.find(item, "FS")));
    }
  }
  return lines;
}

function fileLine(pdf, file) {
  const name = oneLine(plainText(pdf.find(file, "UF") ?? pdf.find(file, "F"))) || "(without a name)";
  const stream = pdf.find(file, "EF", "F") ?? pdf.find(file, "EF", "UF");
  const content = stream instanceof Stream ? pdf.unpack(stream) : undefined;
  return content ? `${name} ${checksum(content)}` : `${name} (its content is not in the file)`;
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
  // Without a password there are no permissions, and people can do everything.
  const { permissions = ~0 } = pdf;
  const denied = ALLOWED.filter(([bit]) => (permissions & bit) === 0).map(([, action]) => action);
  if (denied.length > 0) lines.push(`Not allowed: ${denied.join(", ")}`);
  return lines;
}
