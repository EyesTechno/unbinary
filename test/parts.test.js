import assert from "node:assert/strict";
import { test } from "node:test";
import { Ole } from "../src/ole.js";
import { listStreams } from "../src/parts.js";
import { convertBytes, makeOle, makeWord } from "./helpers.js";

const paragraph = (text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;

// The lines of the list of parts, without the checksum of the file.
async function partsOf(t, text, parts) {
  const { text: shown } = await convertBytes(t, makeWord(paragraph(text), {}, parts));
  return shown.slice(shown.indexOf("== Parts\n"), shown.indexOf("\n\n== File")).split("\n").slice(1);
}
const changed = (before, after) => after.filter((line, index) => line !== before[index]);
const without = (lines) => lines.map((line) => line.replace(/ \d+ bytes [\da-f]{16}$/, ""));

const DOCUMENT = {
  "docProps/core.xml": "<a>Monday</a>",
  "word/settings.xml": "<a/>",
  "word/header1.xml": "<a/>",
  "word/media/image1.png": "a picture",
  "word/vbaProject.bin": "macros",
  "customXml/item1.xml": "<a/>",
};

test("lists the parts that the text does not show, and the others in one line for each group", async (t) => {
  assert.deepEqual(without(await partsOf(t, "Hi", DOCUMENT)), [
    "customXml/item.xml",
    "word/media/image.png",
    "word/vbaProject.bin",
    "(text and formats)",
    "(settings and properties)",
  ]);
});

test("says once that the text changed, and once that somebody saved the file", async (t) => {
  const before = await partsOf(t, "Hi", DOCUMENT);
  const inText = await partsOf(t, "Hello", { ...DOCUMENT, "word/header1.xml": "<b/>" });
  assert.deepEqual(without(changed(before, inText)), ["(text and formats)"]);
  const saved = { "docProps/core.xml": "<a>Tuesday</a>", "word/settings.xml": "<b/>", "word/webSettings.xml": "<a/>" };
  const again = await partsOf(t, "Hi", { ...DOCUMENT, ...saved });
  assert.deepEqual(without(changed(before, again)), ["(settings and properties)"]);
});

test("says once that the charts changed", async (t) => {
  const charts = (axis) => ({
    "word/charts/chart1.xml": `<a id="${axis}"/>`,
    "word/charts/chart2.xml": `<b id="${axis}"/>`,
    "word/charts/colors1.xml": "<c/>",
  });
  const before = await partsOf(t, "Hi", { ...DOCUMENT, ...charts(1) });
  const after = await partsOf(t, "Hi", { ...DOCUMENT, ...charts(2) });
  assert.deepEqual(without(changed(before, after)), ["(charts)"]);
});

test("says nothing if the data that somebody added only have other numbers in their names", async (t) => {
  const { "customXml/item1.xml": data, ...others } = DOCUMENT;
  const before = await partsOf(t, "Hi", { ...others, "customXml/item1.xml": data, "customXml/item2.xml": "<b/>" });
  const after = await partsOf(t, "Hi", { ...others, "customXml/item1.xml": "<b/>", "customXml/item3.xml": data });
  assert.deepEqual(after, before);
});

test("says which picture changed", async (t) => {
  const before = await partsOf(t, "Hi", DOCUMENT);
  const after = await partsOf(t, "Hi", { ...DOCUMENT, "word/media/image1.png": "another picture" });
  assert.deepEqual(without(changed(before, after)), ["word/media/image.png"]);
});

test("notices a name that moved from one part to another", async (t) => {
  const named = (name) => ({ ...DOCUMENT, [name]: "<c/>" });
  const before = await partsOf(t, "Hi", named("word/header2.xml"));
  const after = await partsOf(t, "Hi", named("word/footer2.xml"));
  assert.deepEqual(without(changed(before, after)), ["(text and formats)"]);
});

test("lists the parts of an old Office file in the same way, with its macros in one line", () => {
  const streams = {
    WordDocument: "text",
    "1Table": "formats",
    Data: "a picture",
    "\x05SummaryInformation": "Monday",
    "MsoDataStore/Item": "x",
    "Macros/Module1": "macro",
    "Macros/Module2": "macro",
    "Macros/__SRP_0": "cache",
  };
  const linesOf = (changes) => [...listStreams(new Ole(makeOle({ ...streams, ...changes })))];
  const before = linesOf({});
  assert.deepEqual(without(before), [
    "",
    "== Parts",
    "Data",
    "(macros)",
    "(text and formats)",
    "(settings and properties)",
  ]);
  const saved = linesOf({ "\x05SummaryInformation": "Friday", "Macros/__SRP_0": "another" });
  assert.deepEqual(without(changed(before, saved)), ["(settings and properties)"]);
  const inText = linesOf({ WordDocument: "TEXT", "1Table": "FORMATS" });
  assert.deepEqual(without(changed(before, inText)), ["(text and formats)"]);
});
