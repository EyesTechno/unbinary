import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { Comparison, readFile } from "../../page/comparison.js";
import { TEXTS } from "../../page/i18n.js";
import { translatePieces } from "../../page/translate.js";
import { loadFormats } from "../../src/formats.js";
import { list, say, word } from "../../src/phrase.js";
import { makeWord, wordXml } from "../helpers.js";

const { en, ...others } = TEXTS;
const root = new URL("../../", import.meta.url);
const files = ["src/", "formats/"].flatMap((folder) =>
  readdirSync(new URL(folder, root))
    .filter((name) => name.endsWith(".js"))
    .map((name) => folder + name),
);
const known = files
  .filter((name) => name !== "src/phrase.js")
  .flatMap((name) => idsIn(readFileSync(new URL(name, root), "utf8")));
const withWords = [...new Set(known.map((id) => id.trim()))].filter((id) => /[a-z]/i.test(id.replace(/\{\d+\}/g, "")));

// The id of every say`...` in some code, also of the ones inside others.
function idsIn(code) {
  const ids = [];
  const readText = (start, isPhrase) => {
    let id = "";
    let count = 0;
    let at = start;
    while (code[at] !== "`") {
      if (code.startsWith("${", at)) {
        id += `{${++count}}`;
        at = skipValue(at + 2);
      } else id += code[at++];
    }
    if (isPhrase) ids.push(id);
    return at + 1;
  };
  const skipValue = (start) => {
    let depth = 0;
    let at = start;
    while (code[at] !== "}" || depth > 0) {
      if (code[at] === "`") at = readText(at + 1, code.slice(at - 3, at) === "say");
      else if (code[at] === '"') at = code.indexOf('"', at + 1) + 1;
      else depth += { "{": 1, "}": -1 }[code[at++]] ?? 0;
    }
    return at + 1;
  };
  for (let at = code.indexOf("say`"); at !== -1; at = code.indexOf("say`", at)) at = readText(at + 4, true);
  return ids;
}

const slots = (text) => (text.match(/\{\d+\}/g) ?? []).sort();

test("every phrase of the code has a translation, with the same values", () => {
  assert.deepEqual(idsIn('say`a ${b ? say`c ${"}"}` : `d`} e`; say`f`'), ["c {1}", "a {1} e", "f"]);
  assert.ok(withWords.length > 200, String(withWords.length));
  for (const [lang, { phrases }] of Object.entries(others)) {
    assert.deepEqual(
      withWords.filter((id) => !Object.hasOwn(phrases, id)),
      [],
      lang,
    );
    for (const [id, text] of Object.entries(phrases)) assert.deepEqual(slots(text), slots(id), id);
    // The names of the formats have no values. The rest has to be in the code.
    assert.deepEqual(
      Object.keys(phrases).filter((id) => id.includes("{") && !withWords.includes(id)),
      [],
      lang,
    );
  }
  for (const id of Object.keys(en.phrases)) assert.ok(withWords.includes(id), id);
});

// Two that say the same would hide a change from one to the other.
test("different phrases have different translations", () => {
  // These are never one in the place of the other.
  const equal = [
    "first line 0 pt",
    "not no space between paragraphs of this style",
    "not page break before",
    "tab {1} at {2}",
  ];
  for (const { phrases } of Object.values(others)) {
    const seen = new Map();
    for (const [id, text] of Object.entries(phrases)) {
      if (equal.includes(id)) continue;
      assert.ok(!seen.has(text), `${seen.get(text)} and ${id}: ${text}`);
      seen.set(text, id);
    }
  }
});

// From the specifications of the formats. The borders with drawings and the 38 kinds of numbers stay as in the file.
const NAMES =
  `left center right justify distribute start end auto none nil clear solid baseline superscript subscript paragraph character table numbering
wholeTable firstRow lastRow firstCol lastCol band1Horz band2Horz band1Vert band2Vert nwCell neCell swCell seCell top bottom insideH insideV between bar tl2br tr2bl decimal num
single words double thick dotted dottedHeavy dash dashedHeavy dashLong dashLongHeavy dotDash dashDotHeavy dotDotDash dashDotDotHeavy wave wavyHeavy wavyDouble
heavy dashHeavy dotDashHeavy dotDotDashHeavy wavy wavyDbl singleAccounting doubleAccounting long-dash dot-dash dot-dot-dash dash-dot dash-dot-dot fine-dashed double-thin
dashed triple thinThickSmallGap thickThinSmallGap thinThickThinSmallGap thinThickMediumGap thickThinMediumGap thinThickThinMediumGap thinThickLargeGap thickThinLargeGap
thinThickThinLargeGap doubleWave dashSmallGap dashDotStroked threeDEmboss threeDEngrave outset inset groove ridge hairline
thin medium hair mediumDashed dashDot mediumDashDot dashDotDot mediumDashDotDot slantDashDot diagonal fill centerContinuous distributed
black blue cyan green magenta red yellow white darkBlue darkCyan darkGreen darkMagenta darkRed darkYellow darkGray lightGray mediumGray gray125 gray0625
darkHorizontal darkVertical darkDown darkUp darkGrid darkTrellis lightHorizontal lightVertical lightDown lightUp lightGrid lightTrellis
horzStripe vertStripe diagStripe reverseDiagStripe horzCross diagCross thinHorzStripe thinVertStripe thinDiagStripe thinReverseDiagStripe thinHorzCross thinDiagCross
gradient hatch page column even-page odd-page char lowercase list date time warning information today yesterday tomorrow last7Days lastWeek thisWeek nextWeek lastMonth thisMonth nextMonth
min max percent percentile formula autoMin autoMax sum average count countNums stdDev var custom`.split(/\s+/);

test("the names that files have for formats have a translation", () => {
  for (const [lang, { phrases }] of Object.entries(others))
    assert.deepEqual(
      NAMES.filter((name) => !Object.hasOwn(phrases, name)),
      [],
      lang,
    );
});

const { phrases } = TEXTS.es;
const translate = (phrase, pieces = [[String(phrase), false]]) => translatePieces(phrase, pieces, phrases);
const inSpanish = (phrase) =>
  translate(phrase)
    .map(([text]) => text)
    .join("");

test("translates the words of unbinary and not the ones of the document", () => {
  assert.equal(
    inSpanish(
      say`${'"bold in Page: align center"'}: ${list([say`bold`, say`font ${"bold"}`, say`align ${word("center")}`])}`,
    ),
    '"bold in Page: align center": negrita, fuente bold, alineación: centrada',
  );
  // A name that nobody knows, and a value that looks like the place of another.
  assert.equal(inSpanish(say`underline ${word("{1} constructor")}`), "subrayado {1} constructor");
  assert.equal(inSpanish(say`style ${"{1} toString"}`), "estilo {1} toString");
  // The lines have these characters escaped already.
  assert.deepEqual(translatePieces(say`font ${"a\nb"}`, [["font a\\nb", false]], phrases), [["fuente a\\nb", false]]);
});

test("marks what changed in the same places, also if the order is another", () => {
  assert.deepEqual(
    translate(say`font ${"Old Arial"}`, [
      ["font ", false],
      ["Old", true],
      [" Arial", false],
    ]),
    [
      ["fuente ", false],
      ["Old", true],
      [" Arial", false],
    ],
  );
  const phrase = say`${word("center")} tab at ${"3 pt"}`;
  assert.deepEqual(
    translate(phrase, [
      ["center", true],
      [" tab at 3 pt", false],
    ]),
    [
      ["tabulación ", false],
      ["centrada", true],
      [" en 3 pt", false],
    ],
  );
  assert.deepEqual(
    translate(phrase, [
      ["center tab at ", false],
      ["3", true],
      [" pt", false],
    ]),
    [
      ["tabulación centrada en ", false],
      ["3", true],
      [" pt", false],
    ],
  );
  assert.deepEqual(
    translate(say`${list([say`bold`, say`italic`])}`, [
      ["bold", false],
      [", italic", true],
    ]),
    [
      ["negrita", false],
      [", cursiva", true],
    ],
  );
});

test("compares and shows a document in Spanish, and leaves its text as it is", async () => {
  const formats = await loadFormats();
  const run = (text, properties = "") =>
    `<w:r><w:rPr>${properties}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const styles = (color) =>
    wordXml(
      "styles",
      `<w:style w:type="paragraph" w:styleId="A"><w:name w:val="bold"/><w:rPr><w:b/><w:color w:val="${color}"/></w:rPr></w:style>`,
    );
  // The mark of the paragraph has the style, so no text is bold because of it.
  const mark = '<w:pPr><w:rPr><w:rStyle w:val="A"/></w:rPr></w:pPr>';
  const read = (color, ...runs) => {
    const file = makeWord(
      `<w:p>${runs.join("")}</w:p><w:p>${run("[hidden] not bold")}</w:p><w:p>${mark}${run("[picture]")}</w:p>`,
      { rId1: ["styles", "styles.xml"] },
      { "word/styles.xml": styles(color) },
    );
    return readFile(file, formats);
  };
  const [before, after] = [
    read("FF0000", run("font bold in 14 days")),
    read("00FF00", run("font bold in "), run("14 days", "<w:b/>")),
  ];
  const rowsOf = (translations) =>
    new Comparison(before, after, translations)
      .first(100)
      .rows.filter(({ kind }) => kind !== "gap")
      .map(
        ({ kind, pieces = [] }) =>
          `${kind}: ${pieces.map(([text, isChanged]) => (isChanged ? `<${text}>` : text)).join("")}`,
      );
  assert.deepEqual(rowsOf(phrases), [
    "same: font bold in 14 days",
    "same: [hidden] not bold",
    "same: [picture]",
    "same: ",
    "added: == Formats",
    'added: "14 days" en "font bold in 14 days": negrita',
    "added: ",
    "title: == Styles",
    "removed: bold (párrafo): negrita, color <FF0000>",
    "added: bold (párrafo): negrita, color <00FF00>",
  ]);
  assert.deepEqual(new Comparison(before, after, phrases).summary(), new Comparison(before, after).summary());
  assert.ok(rowsOf().includes('added: "14 days" in "font bold in 14 days": bold'));
});
