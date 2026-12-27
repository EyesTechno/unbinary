import { createHash } from "node:crypto";
import { checksum, shorten } from "./checksum.js";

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
  /^word\/(webSettings|fontTable|stylesWithEffects)\.xml$|^customXml\/itemProps\d+\.xml$/,
  /^xl\/calcChain\.xml$|\/printerSettings\/[^/]+$/,
  /^ppt\/(viewProps|presProps|tableStyles|revisionInfo)\.xml$|^ppt\/changesInfos\//,
];
const isOneOf = (patterns, name) => patterns.some((pattern) => pattern.test(name));

// The parts of an Office file that the text does not show, such as pictures and macros, each one with its checksum. The
// others have one line for all of them, because a small change in the text changes many.
export function* listOfficeParts(zip) {
  const names = partNames(zip);
  const isShown = (name) => isOneOf(SHOWN, name);
  const isSaved = (name) => isOneOf(SAVED, name);
  yield "";
  yield "== Parts";
  yield* linesOf(
    zip,
    names.filter((name) => !isShown(name) && !isSaved(name)),
  );
  yield* groupLine("text and formats", zip, names.filter(isShown));
  yield* groupLine("settings and properties", zip, names.filter(isSaved));
}

// Every part with its checksum.
export function* listParts(zip) {
  yield "";
  yield "== Parts";
  yield* linesOf(zip, partNames(zip));
}

const partNames = (zip) => zip.names.filter((name) => !name.endsWith("/"));

function* linesOf(zip, names) {
  for (const name of names) yield `${name} ${checksum(zip.read(name))}`;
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
