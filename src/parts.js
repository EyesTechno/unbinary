import { createHash } from "node:crypto";
import { posix } from "node:path";
import { shorten, sha256 } from "./checksum.js";
import { compareTexts } from "./order.js";

// The parts of Office files whose text and formats are in the lines, such as "word/document.xml", "xl/tables/table1.xml",
// "ppt/slides/slide2.xml" and "content.xml".
const SHOWN = [
  /^word\/(document|header|footer|footnotes|endnotes|numbering|styles|people|comments\w*?)\d*\.xml$/,
  /^xl\/(workbook|sharedStrings|styles|comments\d*)\.xml$/,
  /^xl\/(worksheets|chartsheets|tables|comments|threadedComments|persons)\/[^/]+\.xml$/,
  /^xl\/drawings\/[^/]+\.(xml|vml)$/,
  /^ppt\/(presentation|commentAuthors|authors)\.xml$/,
  /^ppt\/(slides|slideLayouts|slideMasters|notesSlides|notesMasters|handoutMasters|comments)\/[^/]+\.xml$/,
  /(^|\/)(content|styles)\.xml$/,
];
// The ones that programs write again when somebody saves the file, even if nothing else changed.
const SAVED = [
  /^\[Content_Types\]\.xml$|\.rels$|^META-INF\/manifest\.xml$/,
  /^docProps\/|^Thumbnails\/|^Configurations2\/|(^|\/)(meta|settings)\.xml$/,
  /^(mimetype|manifest\.rdf|layout-cache)$/,
  /^word\/(webSettings|fontTable|stylesWithEffects)\.xml$|^customXml\/itemProps\d+\.xml$/,
  /^xl\/calcChain\.xml$|\/printerSettings\/[^/]+$/,
  /^ppt\/(viewProps|presProps|tableStyles|revisionInfo)\.xml$|^ppt\/changesInfos\//,
];
// The lines show the text of charts, but not all their formats. Programs write all the charts again when somebody saves
// the file, with other numbers inside for their axes.
const CHARTS = /^(word|ppt|xl)\/charts\/[^/]+\.xml$/;
// The same for the old files, which have streams and not parts. The caches of macros are among the ones of saving.
const SHOWN_STREAMS = [/^(\w+\/)?(WordDocument|[01]Table|Workbook|Book|PowerPoint Document)$/];
const SAVED_STREAMS = [
  /^\u0005(Document)?SummaryInformation$|^\u0001(CompObj|Ole)$|^MsoDataStore\//,
  /^(Current User|User Names|Revision Log)$|\/(__SRP_\w+|_VBA_PROJECT)$/,
];
const MACROS = /^(_VBA_PROJECT_CUR|Macros)\//;

const isOneOf = (patterns, name) => patterns.some((pattern) => pattern.test(name));

// The parts of an Office file that the text does not show, such as pictures and macros, each one with its checksum. The
// others have one line for all the ones of a group, because a small change in the text changes many.
export function* listOfficeParts(zip) {
  const names = partNames(zip);
  const isShown = (name) => isOneOf(SHOWN, name);
  const isSaved = (name) => isOneOf(SAVED, name);
  yield "";
  yield "== Parts";
  const inText = named.get(zip) ?? new Set();
  const isChart = (name) => CHARTS.test(name);
  const others = names.filter((name) => !isShown(name) && !isSaved(name) && !isChart(name) && !inText.has(name));
  yield* others.map((name) => lineOf(zip, name, withoutNumber(name))).sort(compareTexts);
  yield* groupLine("charts", zip, names.filter(isChart));
  yield* groupLine("text and formats", zip, names.filter(isShown));
  yield* groupLine("settings and properties", zip, names.filter(isSaved));
}

// The same for an old Office file. Its macros are in many streams.
export function* listStreams(ole) {
  const { names } = ole;
  const isShown = (name) => isOneOf(SHOWN_STREAMS, name);
  const isSaved = (name) => isOneOf(SAVED_STREAMS, name);
  const others = names.filter((name) => !isShown(name) && !isSaved(name));
  yield "";
  yield "== Parts";
  yield* others.filter((name) => !MACROS.test(name)).map((name) => lineOf(ole, name));
  yield* groupLine(
    "macros",
    ole,
    others.filter((name) => MACROS.test(name)),
  );
  yield* groupLine("text and formats", ole, names.filter(isShown));
  yield* groupLine("settings and properties", ole, names.filter(isSaved));
}

// Every part with its checksum.
export function* listParts(zip) {
  yield "";
  yield "== Parts";
  for (const name of partNames(zip)) yield lineOf(zip, name);
}

const partNames = (zip) => zip.names.filter((name) => !name.endsWith("/"));

function lineOf(zip, part, name = part) {
  const bytes = zip.read(part);
  return `${name} ${bytes.length} bytes ${shorten(hashOf(bytes))}`;
}

// The same picture can be in many slides, and its bytes are always the same object.
const hashes = new WeakMap();
function hashOf(bytes) {
  if (!hashes.has(bytes)) hashes.set(bytes, sha256(bytes));
  return hashes.get(bytes);
}

// Office gives a number to each picture, such as "ppt/media/image12.png", and changes it when others are added or
// removed. LibreOffice gives them a long one, such as "Pictures/10000201000002930000010C41725253.png", and another when a
// different version saves the file. So the name goes without it, and what tells apart two pictures is what they have
// inside. The data in "customXml/item1.xml" can also have another number each time that Office saves the file.
const withoutNumber = (name) =>
  name
    .replace(/^((?:word|ppt|xl|customXml)\/.*[a-z_])\d+(\.\w+)$/i, "$1$2")
    .replace(/^(Pictures|media)\/[^/]+?(\.\w+)$/, "$1/image$2");

// The parts of each file whose checksum is in the text.
const named = new WeakMap();

// What the text shows in the place of a part with a number, such as "image.png 5f8a2c31". The checksum of a chart or a
// SmartArt would only say that something changed, and their text is shown too.
export function shortName(zip, part) {
  const name = withoutNumber(part);
  if (name === part || !zip.has(part)) return part;
  const short = posix.basename(name);
  if (short.endsWith(".xml")) return short;
  if (!named.has(zip)) named.set(zip, new Set());
  named.get(zip).add(part);
  return `${short} ${hashOf(zip.read(part)).slice(0, 8)}`;
}

function* groupLine(title, zip, names) {
  if (names.length === 0) return;
  const hash = createHash("sha256");
  let size = 0;
  for (const name of names) {
    const bytes = zip.read(name);
    hash.update(`${name} ${bytes.length}\n`).update(bytes);
    size += bytes.length;
  }
  yield `(${title}) ${size} bytes ${shorten(hash.digest("hex"))}`;
}
