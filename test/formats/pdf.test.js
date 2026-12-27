import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { contentOf, convertBytes } from "../helpers.js";

// The instructions of a page end with a new line.
const describe = (content) =>
  `content ${content.length + 1} bytes ${createHash("sha256").update(`${content}\n`).digest("hex").slice(0, 16)}`;
const latin1 = (text) => Buffer.from(text, "latin1");
const stream = (content, dict = "") =>
  Buffer.concat([
    latin1(`<<${dict} /Length ${content.length}>>\nstream\n`),
    Buffer.from(content),
    latin1("\nendstream"),
  ]);
const packed = (content, dict = "") => stream(deflateSync(content), `/Filter /FlateDecode ${dict}`);

// The objects are { number: content }, and the first one is the root.
function makePdf(objects, { trailer = "", table = true } = {}) {
  const parts = [latin1("%PDF-1.7\n")];
  const places = [];
  let size = parts[0].length;
  const add = (content) => {
    parts.push(Buffer.from(content));
    size += parts.at(-1).length;
  };
  for (const [number, content] of Object.entries(objects)) {
    places.push([number, size]);
    add(
      Buffer.concat([
        latin1(`${number} 0 obj\n`),
        Buffer.isBuffer(content) ? content : latin1(content),
        latin1("\nendobj\n"),
      ]),
    );
  }
  const start = size;
  if (table)
    add(`xref\n${places.map(([number, at]) => `${number} 1\n${String(at).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<</Root 1 0 R ${trailer}>>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(parts);
}

const FONT = "<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>";

// One page with these instructions, and more objects from the number 10.
function makePage(content, { page = "", font = FONT, resources = "", root = "", others = {}, ...options } = {}) {
  const objects = {
    1: `<</Type /Catalog /Pages 2 0 R ${root}>>`,
    2: "<</Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 200 100]>>",
    3: `<</Type /Page /Parent 2 0 R /Contents 4 0 R ${page} /Resources <</Font <</F 5 0 R>> ${resources}>>>>`,
    4: Buffer.isBuffer(content) ? content : stream(content),
    5: font,
    ...others,
  };
  return makePdf(objects, options);
}

// The lines of the first page, without its title.
async function pageOf(t, bytes) {
  const lines = await contentOf(t, bytes);
  assert.equal(lines[0], "== Page");
  return lines.slice(1, lines.indexOf(""));
}

const show = (text) => `BT /F 10 Tf 10 50 Td ${text} ET`;

test("shows the text of each page, in lines", async (t) => {
  const content =
    "BT /F 10 Tf 10 80 Td (One \\(1\\)) Tj 0 -12 Td [(Tw) 20 (o) -400 (words)] TJ 14 TL (Three) ' 60 0 Td (far) Tj ET";
  const bytes = makePdf({
    1: "<</Type /Catalog /Pages 2 0 R>>",
    2: "<</Type /Pages /Kids [3 0 R 6 0 R] /Count 2 /MediaBox [0 0 200 100] /Resources <</Font <</F 5 0 R>>>>>>",
    3: "<</Type /Page /Parent 2 0 R /Contents 4 0 R>>",
    4: packed(content),
    5: FONT,
    6: "<</Type /Page /Parent 2 0 R /Contents [7 0 R 8 0 R] /Rotate 90 /MediaBox [0 0 595.276 842]>>",
    7: stream("BT /F 10 Tf"),
    8: stream("(Next) Tj ET"),
  });
  assert.deepEqual(await contentOf(t, bytes), [
    "== Page",
    "One (1)",
    "Two words",
    "Three far",
    "",
    "== Page",
    "Next",
    "",
    "== Pages",
    `200 x 100, ${describe(content)}`,
    `595.28 x 842 turned 90, ${describe("BT /F 10 Tf\n(Next) Tj ET")}`,
  ]);
});

test("does not add spaces to a text only because it moved", async (t) => {
  const places = Array.from(
    { length: 40 },
    (_, index) => `1 0 0 1 ${index * 7.3} ${800 - index * 12.7} Tm [(A) -150 (B) -160 (C)] TJ`,
  );
  assert.deepEqual(
    await pageOf(t, makePage(`BT /F 9.96 Tf ${places.join(" ")} ET`)),
    places.map(() => "AB C"),
  );
});

test("puts an accent that is drawn on its own on the letter under it", async (t) => {
  const font = `<</Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 32 /LastChar 255 /Widths 10 0 R
    /Encoding /WinAnsiEncoding>>`;
  const others = { 10: `[${"500 ".repeat(224)}]` };
  const linesOf = (content) => pageOf(t, makePage(`BT /F 10 Tf 10 50 Td ${content} ET`, { font, others }));
  // The letter starts where the accent does, and not after it.
  assert.deepEqual(await linesOf("(Abh) Tj <A8> Tj 15 0 Td (angig) Tj"), ["Abhängig"]);
  // With no letter under them, they are only signs.
  assert.deepEqual(await linesOf("(a) Tj <A8> Tj (b) Tj"), ["a¨b"]);
  assert.deepEqual(await linesOf("(a) Tj <A8> Tj 5 0 Td (1) Tj"), ["a¨1"]);
});

// A font with these pieces of text, and the instructions that draw some of them.
function makeLetters(...pieces) {
  const all = [...new Set(pieces)];
  const codeOf = (piece) => (all.indexOf(piece) + 1).toString(16).padStart(2, "0");
  const lettersOf = (piece) => Buffer.from(piece, "utf16le").swap16().toString("hex");
  const map = all.map((piece) => `1 beginbfchar <${codeOf(piece)}> <${lettersOf(piece)}> endbfchar`).join("\n");
  const font =
    "<</Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 1 /LastChar 200 /Widths 10 0 R /ToUnicode 11 0 R>>";
  const others = { 10: `[${"500 ".repeat(200)}]`, 11: packed(map) };
  return { options: { font, others }, draw: (list) => `<${list.map(codeOf).join("")}> Tj` };
}

test("puts text from right to left in the order in which people read it", async (t) => {
  // As they look from left to right, which is how most programs write them.
  const lines = {
    "שלום עולם, 30 ימים": [..."םימי 30 ,םלוע םולש"],
    "עד 1.5.2024 (סעיף 2)": [...")2 ףיעס( 1.5.2024 דע"],
    // The same with the shapes of the brackets and not what they are.
    "חוזה (סעיף 2)": [..."(2 ףיעס) הזוח"],
    "חברת Bright Corner, 30%": [..."30% ,Bright Corner תרבח"],
    "The word שלום עולם means hello world": [..."The word םלוע םולש means hello world"],
    // One shape can be several letters, which stay in their order.
    بلاد: ["د", "لا", "ب"],
    // With the marks before their letter, and after it.
    عَلَيْكُم: ["م", "\u064f", "ك", "\u0652", "ي", "\u064e", "ل", "\u064e", "ع"],
    عَلَيْ: ["ي", "\u0652", "ل", "\u064e", "ع", "\u064e"],
  };
  const { options, draw } = makeLetters(...Object.values(lines).flat());
  const content = Object.values(lines).map((list) => `${draw(list)} 0 -12 Td`);
  assert.deepEqual(
    await pageOf(t, makePage(`BT /F 10 Tf 10 180 Td ${content.join(" ")} ET`, options)),
    Object.keys(lines),
  );
});

test("follows a line that goes from right to left in the file too", async (t) => {
  const line = [..."חנות 400 שקל"];
  const { options, draw } = makeLetters(...line, "|");
  // Each letter in its place, from the right. The digits of a number go to the right.
  const places = line.map((_, index) => 150 - index * 5);
  [places[5], places[7]] = [places[7], places[5]];
  const letters = line.map((letter, index) => `1 0 0 1 ${places[index]} 50 Tm ${draw([letter])}`);
  // Two cells of a table, and another line.
  const word = (x, y, text) => `1 0 0 1 ${x} ${y} Tm ${draw([...text].reverse())}`;
  const content = [...letters, word(150, 30, "חנות"), word(60, 30, "שקל"), word(150, 10, "שקל")];
  assert.deepEqual(await pageOf(t, makePage(`BT /F 10 Tf ${content.join(" ")} ET`, options)), [
    "חנות 400 שקל",
    "חנות שקל",
    "שקל",
  ]);
});

test("does not take long with a very long line from right to left", async (t) => {
  const { options, draw } = makeLetters("ש", "%", "a", " ", "(");
  const content = `BT /F 10 Tf ${draw(["ש", "%", "a", " ", "("]).repeat(100_000)} ET`;
  const { text, problem } = await convertBytes(t, makePage(packed(content), options), { seconds: 6 });
  assert.equal(problem, undefined);
  assert.equal(text.split("\n")[1].length, 500_000);
});

test("does not take long with a very long page", async (t) => {
  const content = `BT /F 10 Tf 10 50 Td ${"[(word) -500 (next) -500] TJ ".repeat(100_000)} ET`;
  const { text } = await convertBytes(t, makePage(packed(content)), { seconds: 6 });
  assert.ok(text.startsWith("== Page\nword next word next "), text.slice(0, 200));
});

test("knows the letters of each kind of font", async (t) => {
  const letters = async (font, text, others = {}) =>
    (await pageOf(t, makePage(show(`${text} Tj`), { font, others })))[0];
  const type1 = (rest) => `<</Type /Font /Subtype /Type1 /BaseFont ${rest}>>`;
  assert.equal(await letters(type1("/Helvetica /Encoding /WinAnsiEncoding"), "(\\200 \\351)"), "€ é");
  assert.equal(await letters(type1("/Helvetica /Encoding /MacRomanEncoding"), "(\\216)"), "é");
  assert.equal(await letters(type1("/Symbol"), "(abc)"), "αβχ");
  assert.equal(await letters(type1("/ZapfDingbats"), "(4)"), "✔");
  const differences = "/Helvetica /Encoding <</Differences [1 /eacute /uni20AC /f_i /fi /u1F600 /strange]>>";
  assert.equal(await letters(type1(differences), "<010203040506>"), "é€fifi😀\ufffd");

  const map =
    "1 beginbfchar <01> <00410042> endbfchar 2 beginbfrange <02> <04> <0061> <05> <06> [<0078> <D83DDE00>] endbfrange";
  assert.equal(await letters(type1("/X /ToUnicode 10 0 R"), "<010203040506>", { 10: packed(map) }), "ABabcx😀");

  const long = "1 beginbfrange <00> <FF> <0100> endbfrange 1 beginbfrange <02> <02> <0062> endbfrange";
  assert.equal(await letters(type1("/X /ToUnicode 10 0 R"), "<0102>", { 10: packed(long) }), "āb");

  const composite = (rest, child = "") =>
    `<</Type /Font /Subtype /Type0 ${rest} /DescendantFonts [<</Subtype /CIDFontType2 ${child}>>]>>`;
  assert.equal(
    await letters(composite("/Encoding /Identity-H /ToUnicode 10 0 R"), "<00010003>", { 10: stream(map) }),
    "ABb",
  );
  assert.equal(await letters(composite("/Encoding /90ms-RKSJ-H"), "<41 93FA 967B>"), "A日本");
  assert.equal(await letters(composite("/Encoding /UniGB-UCS2-H"), "<4E2D 6587>"), "中文");
});

test("uses the letters inside the font if the PDF does not say them", async (t) => {
  // A font with only a list: the glyph 1 is A, and the 2 is B.
  const list = Buffer.from(
    "00000001 0003 0001 0000000c 000c 0000 0000001c 00000000 00000001 00000041 00000042 00000001".replaceAll(" ", ""),
    "hex",
  );
  const head = Buffer.alloc(28);
  head.writeUInt16BE(1, 4);
  head.write("cmap", 12);
  head.writeUInt32BE(28, 20);
  head.writeUInt32BE(list.length, 24);
  const others = { 10: stream(Buffer.concat([head, list])), 11: stream(Buffer.from([0, 0, 0, 0, 0, 1])) };
  const font = (map) =>
    `<</Type /Font /Subtype /Type0 /Encoding /Identity-H /DescendantFonts [<</FontDescriptor <</FontFile2 10 0 R>> ${map}>>]>>`;
  assert.deepEqual(await pageOf(t, makePage(show("<00010002> Tj"), { font: font(""), others })), ["AB"]);
  assert.deepEqual(await pageOf(t, makePage(show("<00020001> Tj"), { font: font("/CIDToGIDMap 11 0 R"), others })), [
    "A\ufffd",
    "(the file does not say what 1 of the letters are)",
  ]);
  const type1 = "<</Type /Font /Subtype /Type1 /BaseFont /X /FontDescriptor <</Flags 4 /FontFile 10 0 R>>>>";
  const program = stream("/Encoding 256 array dup 1 /H put dup 2 /i put readonly def currentfile eexec ...");
  assert.deepEqual(await pageOf(t, makePage(show("<0102> Tj"), { font: type1, others: { 10: program } })), ["Hi"]);
});

test("says when nobody can know the letters", async (t) => {
  const font = "<</Type /Font /Subtype /Type3 /FontMatrix [0.01 0 0 0.01 0 0] /Encoding <</Differences [1 /a1 /a2]>>>>";
  assert.deepEqual(await pageOf(t, makePage(show("<0102> Tj"), { font })), [
    "\ufffd\ufffd",
    "(the file does not say what 2 of the letters are)",
  ]);
});

test("shows text in drawings, and the one that takes the place of letters", async (t) => {
  const others = {
    10: stream("BT /F 10 Tf (inside) Tj ET /X Do", "/Type /XObject /Subtype /Form"),
    11: stream("abc", "/Type /XObject /Subtype /Image /Width 2 /Height 3"),
  };
  const content = `q 1 0 0 1 0 50 cm /X Do Q /I Do /I Do ${show("/Span <</ActualText (real)>> BDC (xx) Tj EMC")} BI /W 1 /H 1 ID (no) Tj EI ${show("0 -20 Td (end) Tj")}`;
  assert.deepEqual(await pageOf(t, makePage(content, { resources: "/XObject <</X 10 0 R /I 11 0 R>>", others })), [
    "inside",
    "real",
    "end",
    "[image 2 x 3] 3 bytes ba7816bf8f01cfea",
  ]);
});

test("reads a drawing that is on every page, such as a logo, without counting it each time", async (t) => {
  const others = {
    10: packed(`${"1 2 m 3 4 l S ".repeat(100)} BT /F 10 Tf 10 80 Td (Logo) Tj ET`, "/Type /XObject /Subtype /Form"),
  };
  const lines = [];
  for (let number = 100; number < 150; number++) {
    others[number] = "<</Type /Page /Contents 4 0 R /Resources <</Font <</F 5 0 R>> /XObject <</X 10 0 R>>>>>>";
    lines.push("== Page", "Logo", "Text");
  }
  others[2] = `<</Type /Pages /Kids [${Object.keys(others)
    .filter((number) => number >= 100)
    .map((number) => `${number} 0 R`)
    .join(" ")}]>>`;
  const { text } = await convertBytes(t, makePage(`/X Do ${show("(Text) Tj")}`, { others }), { unpackedBytes: 20_000 });
  assert.deepEqual(text.split("\n").slice(0, 200).filter(Boolean).slice(0, 150), lines);
});

// A file with these pages. Each one is a list of [text, left, height], or only the text, which goes 12 below the last.
// All the letters are 5 wide and 10 high.
function makePages(pages) {
  const others = { 5: `<</Type /Font /Subtype /Type1 /FirstChar 32 /LastChar 255 /Widths [${"500 ".repeat(224)}]>>` };
  const kids = pages.map((lines, index) => {
    const number = 100 + index * 2;
    let down = 380;
    const content = lines.map((line) => {
      const [text, left = 20, place = down] = [line].flat();
      down = place - 12;
      return `BT /F 10 Tf ${left} ${place} Td <${latin1(text).toString("hex")}> Tj ET`;
    });
    others[number] = `<</Type /Page /Parent 2 0 R /Contents ${number + 1} 0 R /Resources <</Font <</F 5 0 R>>>>>>`;
    others[number + 1] = stream(content.join("\n"));
    return `${number} 0 R`;
  });
  others[2] = `<</Type /Pages /Kids [${kids.join(" ")}] /MediaBox [0 0 390 400]>>`;
  return makePage("", { others });
}

const RULES = ["pays", "answers", "travels", "writes", "works", "learns", "leaves", "returns"].map(
  (action) =>
    `If one of the sides ${action} later than the agreement says, the other one can ask for the cost of it in the ` +
    `thirty days after, with a letter that explains what happened, and nobody has to accept it when it ${action} again.`,
);
const LINES_ON_PAGE = 10;

// The same as a word processor does: lines of up to 70 letters, a space after each paragraph, and new pages.
function layOut(paragraphs, { headerOf = () => "Agreement", footerOf = (number) => `Page ${number}` } = {}) {
  const lines = paragraphs.flatMap((text) => [...text.match(/.{1,70}(?= |$)/g).map((line) => line.trim()), ""]);
  const pages = [];
  for (let at = 0; at < lines.length; at += LINES_ON_PAGE) {
    const number = pages.length + 1;
    const own = lines.slice(at, at + LINES_ON_PAGE).map((text, index) => [text, 20, 350 - index * 12]);
    pages.push([[headerOf(number), 20, 380], ...own.filter(([text]) => text), [footerOf(number), 200, 10]]);
  }
  return makePages(pages);
}

// The lines that are only in one of the two, without the ones about the pages.
async function changesOf(t, before, after) {
  const [old, now] = await Promise.all(
    [before, after].map(async (bytes) => {
      const lines = await contentOf(t, bytes);
      return lines.slice(0, lines.indexOf("== Pages"));
    }),
  );
  return [
    ...old.filter((line) => !now.includes(line)).map((line) => `- ${line}`),
    ...now.filter((line) => !old.includes(line)).map((line) => `+ ${line}`),
  ];
}

test("only shows what changed if the text after it moves to other lines and pages", async (t) => {
  const before = layOut(RULES);
  assert.deepEqual((await contentOf(t, before)).slice(0, -3), [
    "== Text",
    ...RULES,
    "",
    "== Header",
    "Agreement",
    "",
    "== Footer",
    "Page [number]",
  ]);
  const added = `${RULES[0]} This one is new.`;
  assert.deepEqual(await changesOf(t, before, layOut([added, ...RULES])), [`+ ${added}`]);
  const changed = RULES[2].replace("thirty days", "thirty working days");
  assert.deepEqual(await changesOf(t, before, layOut(RULES.with(2, changed))), [`- ${RULES[2]}`, `+ ${changed}`]);
});

test("shows a change in a header or a footer, also if it is on one page", async (t) => {
  const before = layOut(RULES);
  const headerOf = (number) => (number === 2 ? "Contract" : "Agreement");
  assert.deepEqual(await changesOf(t, before, layOut(RULES, { headerOf })), [
    "+ Contract",
    "+ (not on 1 of the pages)",
  ]);
  const footerOf = (number) => `Page ${number + 4}`;
  assert.deepEqual(await changesOf(t, before, layOut(RULES, { footerOf })), ["- Page [number]", "+ Page [number + 4]"]);
});

test("does not take a number that is not the one of the page for it", async (t) => {
  const pages = (numbers) => makePages(numbers.map((number, index) => [`Total ${number}`, `Text of ${index} here`]));
  assert.deepEqual(await changesOf(t, pages([12, 15, 11]), pages([12, 16, 11])), ["- Total 15", "+ Total 16"]);
  const lines = await contentOf(t, pages([1041, 1042, 1043]));
  assert.deepEqual(
    lines.filter((line) => line.startsWith("Total")),
    ["Total 1041", "Total 1042", "Total 1043"],
  );
});

test("knows the number of slides that show something new in several steps", async (t) => {
  const slides = (numbers, all) => makePages(numbers.map((number) => ["Terms", [`${number}/${all}`, 300, 10]]));
  const lines = await contentOf(t, slides([1, 2, 2, 2, 3, 5], 5));
  assert.equal(lines.filter((line) => line === "[number]/5").length, 6);
});

test("does not join lines that somebody ended, nor the ones of lists, tables and forms", async (t) => {
  const long = "This line is as long as the page and the next one goes on with the same";
  const lines = [
    long,
    "sentence.",
    "A short line",
    "and another one that the writer did not want next to it, and is also long",
    "- One thing of a list that is almost as long as the page in which it goes",
    "- Another thing",
    long,
    "and here it ends.",
  ];
  assert.deepEqual(await pageOf(t, makePages([lines])), [
    `${long} sentence.`,
    ...lines.slice(2, 6),
    `${long} and here it ends.`,
  ]);
});

test("keeps the pages of a form apart, with all that each one says", async (t) => {
  const formOf = (name, number) => ["Client", [name, 200], `Page ${number} of 3`];
  const lines = await contentOf(t, makePages([formOf("Ana", 1), formOf("Luis", 2), formOf("Eva", 3)]));
  const pageWith = (name) => ["== Page", "Client", name, "Page [number] of 3", ""];
  assert.deepEqual(lines.slice(0, 15), ["Ana", "Luis", "Eva"].flatMap(pageWith));
});

test("knows if a hyphen at the end of a line is of the word", async (t) => {
  const joinedWith = async (start, end, ...others) => {
    const first = `${"Many words before it, so that the line gets to the end of ".padEnd(70 - start.length, "x")} ${start}`;
    const [line] = await pageOf(t, makePages([[first, `${end} and more words.`, ...others]]));
    return line.slice(first.length - start.length);
  };
  assert.equal(await joinedWith("agree-", "ment"), "agreement and more words.");
  assert.equal(await joinedWith("well-", "known"), "wellknown and more words.");
  assert.equal(await joinedWith("well-", "known", "A well-known one."), "well-known and more words.");
  assert.equal(await joinedWith("well-", "known", "The well is known."), "well-known and more words.");
});

test("shows links,fields and comments", async (t) => {
  const page = "/Annots [10 0 R 11 0 R 12 0 R 13 0 R 14 0 R 15 0 R 16 0 R]";
  const others = {
    10: "<</Subtype /Link /A <</S /URI /URI (https://example.com)>>>>",
    11: "<</Subtype /Widget /Parent 20 0 R /T (name) /V <FEFF00C1006E0061>>>",
    12: "<</Subtype /Widget /FT /Tx /Ff 8192 /T (secret) /V (hunter2)>>",
    13: "<</Subtype /Widget /FT /Btn /T (agree) /V /Yes>>",
    14: "<</Subtype /Widget /FT /Sig /T (signature) /V <</Name (Ana)>>>>",
    15: "<</Subtype /Text /T (Ana) /Contents (Is this\\nright?)>>",
    16: "<</Subtype /Widget /FT /Ch /T (many) /V [(a) (b)]>>",
    20: "<</FT /Tx /T (person)>>",
  };
  assert.deepEqual(await pageOf(t, makePage(show("(Form) Tj"), { page, others })), [
    "Form",
    "[link] https://example.com",
    "[field person.name] Ána",
    "[field secret] (a password)",
    "[field agree] Yes",
    "[field signature] (signed) Ana",
    "[comment] Ana: Is this<br>right?",
    "[field many] a, b",
  ]);
});

test("leaves out only the links that an editor puts on each title and that go nowhere", async (t) => {
  const others = {
    10: "<</Subtype /Link /A <</S /URI /URI (af://n146)>>>>",
    11: "<</Subtype /Link /A <</S /URI /URI (https://example.com/af://n146)>>>>",
    12: "<</Subtype /Link /A <</S /URI /URI (af://notes)>>>>",
  };
  const page = "/Annots [10 0 R 11 0 R 12 0 R]";
  assert.deepEqual(await pageOf(t, makePage(show("(Text) Tj"), { page, others })), [
    "Text",
    "[link] https://example.com/af://n146",
    "[link] af://notes",
  ]);
});

test("shows bookmarks, attachments and properties", async (t) => {
  const root = "/Outlines 10 0 R /Names <</EmbeddedFiles <</Names [(a) 14 0 R]>>>>";
  const others = {
    10: "<</First 11 0 R>>",
    11: "<</Title (One) /First 12 0 R /Next 13 0 R>>",
    12: "<</Title (Inside)>>",
    // It goes back to the first one.
    13: "<</Title (Two) /Next 11 0 R>>",
    14: "<</Type /Filespec /UF (data.txt) /EF <</F 15 0 R>>>>",
    15: packed("abc"),
    16: "<</Title (Report) /Author <EFBBBFC3816E61> /Producer (X) /ModDate (D:2026)>>",
  };
  const lines = await contentOf(t, makePage(show("(x) Tj"), { root, others, trailer: "/Info 16 0 R" }));
  assert.deepEqual(lines.slice(3, -2), [
    "== Bookmarks",
    "- One",
    "  - Inside",
    "- Two",
    "",
    "== Attachments",
    "data.txt 3 bytes ba7816bf8f01cfea",
    "",
    "== Properties",
    "Author: Ána",
    "Title: Report",
    "",
  ]);
});

test("reads objects that are packed together, with a table that is packed too", async (t) => {
  const objects = [
    "<</Type /Catalog /Pages 2 0 R>>",
    "<</Type /Pages /Kids [3 0 R]>>",
    "<</Type /Page /Contents 4 0 R /Resources <</Font <</F 5 0 R>>>>>>",
    FONT,
  ];
  const numbers = [1, 2, 3, 5];
  let at = 0;
  const places = objects.map((object, index) => {
    const place = `${numbers[index]} ${at}`;
    at += object.length + 1;
    return place;
  });
  const first = `${places.join(" ")} `;
  const start = latin1("%PDF-1.7\n4 0 obj\n");
  const page = Buffer.concat([stream(show("(Packed) Tj")), latin1("\nendobj\n6 0 obj\n")]);
  const list = Buffer.concat([
    packed(first + objects.join(" "), `/Type /ObjStm /N 4 /First ${first.length}`),
    latin1("\nendobj\n"),
  ]);
  const table = start.length + page.length + list.length;
  const rows = [
    [2, 6],
    [2, 6],
    [2, 6],
    [1, 9],
    [2, 6],
    [1, start.length + page.length - 8],
    [1, table],
  ];
  // Each row is stored as its difference with the one above.
  const bytes = rows.map(([kind, place]) => [kind, place >> 8, place & 255, 0]);
  const packedRows = bytes.flatMap((row, index) => [
    2,
    ...row.map((byte, column) => (byte - (bytes[index - 1]?.[column] ?? 0)) & 255),
  ]);
  const dict = "/Type /XRef /W [1 2 1] /Index [1 7] /Root 1 0 R /DecodeParms <</Predictor 12 /Columns 4>>";
  const file = Buffer.concat([
    start,
    page,
    list,
    latin1("7 0 obj\n"),
    packed(Buffer.from(packedRows), dict),
    latin1(`\nendobj\nstartxref\n${table}\n%%EOF`),
  ]);
  assert.deepEqual(await pageOf(t, file), ["Packed"]);
  // Without the table, it finds them.
  assert.deepEqual(await pageOf(t, file.subarray(0, -30)), ["Packed"]);
});

test("reads other kinds of compression", async (t) => {
  const content = show("(Hi) Tj");
  const hex = stream(`${latin1(content).toString("hex")}>`, "/Filter /ASCIIHexDecode");
  const runs = stream(
    Buffer.concat([Buffer.from([content.length - 1]), latin1(content), Buffer.from([255, 32, 128])]),
    "/Filter [/RunLengthDecode]",
  );
  // The example in the specification of LZW, as text in base 85.
  const lzw = stream(Buffer.from("800b6050220c0c8501", "hex"), "/Filter /LZWDecode");
  const base85 = stream("<~9jqo^~>", "/Filter /ASCII85Decode");
  assert.deepEqual(await pageOf(t, makePage(hex)), ["Hi"]);
  assert.deepEqual(await pageOf(t, makePage(runs)), ["Hi"]);
  assert.equal((await contentOf(t, makePage(lzw))).at(-1), `200 x 100, ${describe("-----A---B")}`);
  assert.equal((await contentOf(t, makePage(base85))).at(-1), `200 x 100, ${describe("Man ")}`);
});

test("reads encrypted files with an empty password", async (t) => {
  for (const [name, file] of Object.entries(LOCKED)) {
    const lines = await contentOf(t, Buffer.from(file, "base64"));
    assert.equal(lines[1], "Locked", name);
    assert.ok(lines.includes("Title: Secret"), name);
    assert.ok(lines.includes("Not allowed: print, change, copy, comment"), name);
  }
  const { problem } = await convertBytes(t, Buffer.from(WITH_PASSWORD, "base64"));
  assert.equal(problem, "it is encrypted");
});

test("reads files with damage, and says which parts it could not read", async (t) => {
  const good = makePage(show("(Text) Tj"));
  const text = good.toString("latin1");
  assert.deepEqual(await pageOf(t, makePage(show("(Text) Tj"), { table: false })), ["Text"]);
  assert.deepEqual(await pageOf(t, latin1(text.replace("%PDF-1.7\n", "%PDF-1.7\n% moves all the places\n"))), ["Text"]);
  assert.deepEqual(await pageOf(t, latin1(text.replace(/\/Length \d+/g, "/Length 3"))), ["Text"]);
  assert.deepEqual(await pageOf(t, makePage(stream("not packed", "/Filter /FlateDecode"))), [
    "(a part of this page is damaged)",
  ]);
  assert.deepEqual(await pageOf(t, makePage(`) >> ] 5 Td (a) Tm ${show("(Text) Tj 1 Td")} Q Q EMC`)), ["Text"]);
  // Groups that are inside themselves.
  assert.deepEqual(
    await contentOf(t, makePdf({ 1: "<</Pages 2 0 R>>", 2: "<</Kids [2 0 R 3 0 R]>>", 3: "3 0 R" })),
    [],
  );

  for (const bytes of [latin1("%PDF-1.7\n"), makePdf({ 1: "<<>>" }), makePdf({ 1: "[".repeat(100_000) })]) {
    assert.equal((await convertBytes(t, bytes)).problem, "the PDF is damaged");
  }
  for (let size = 9; size < good.length; size += 7) {
    const { problem } = await convertBytes(t, good.subarray(0, size));
    assert.ok([undefined, "the PDF is damaged"].includes(problem), `${size}: ${problem}`);
  }
});

test("stops with drawings that repeat themselves too much", async (t) => {
  const others = {};
  for (let number = 10; number < 30; number++) {
    const resources = `/Resources <</XObject <</X ${number + 1} 0 R>>>>`;
    others[number] = stream("/X Do ".repeat(20), `/Subtype /Form ${resources}`);
  }
  const { problem } = await convertBytes(t, makePage("/X Do", { resources: "/XObject <</X 10 0 R>>", others }), {
    seconds: 1,
  });
  assert.equal(problem, "it took more than 1 seconds");
});

// The page with "Locked", encrypted by qpdf with RC4, AES of 128 bits and AES of 256 bits.
const LOCKED = {
  rc4:
    "JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvUGFnZXMgMyAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1RpdGxlIDxiM2ZhYTQwZjM4MmI+ID4+CmVu" +
    "ZG9iagozIDAgb2JqCjw8IC9Db3VudCAxIC9LaWRzIFsgNCAwIFIgXSAvVHlwZSAvUGFnZXMgPj4KZW5kb2JqCjQgMCBvYmoKPDwgL0NvbnRlbnRzIDUgMCBSIC9NZWRpYUJveCBb" +
    "IDAgMCAyMDAgMTAwIF0gL1BhcmVudCAzIDAgUiAvUmVzb3VyY2VzIDw8IC9Gb250IDw8IC9GIDYgMCBSID4+ID4+IC9UeXBlIC9QYWdlID4+CmVuZG9iago1IDAgb2JqCjw8IC9M" +
    "ZW5ndGggMzkgL0ZpbHRlciAvRmxhdGVEZWNvZGUgPj4Kc3RyZWFtCrCFq6qtc6emj6Rx1QrHVg6U6ekmzffIy1pP2V60VObhZxvVEVsfemVuZHN0cmVhbQplbmRvYmoKNiAwIG9i" +
    "ago8PCAvQmFzZUZvbnQgL0hlbHZldGljYSAvU3VidHlwZSAvVHlwZTEgL1R5cGUgL0ZvbnQgPj4KZW5kb2JqCjcgMCBvYmoKPDwgL0ZpbHRlciAvU3RhbmRhcmQgL0xlbmd0aCAx" +
    "MjggL08gPDU2NmZhODczZWUzM2M3OTdjZDNiOTA0ZmRhZGY4MTRhZmEzNGRmOWEzOGY2ZWQ0MWI5ODRlMmM2ZGEyYWE2ZjU+IC9QIC0zMzkyIC9SIDMgL1UgPGM3NmUyZGJkNDhm" +
    "ODJjM2I5MDYwZmUxNDk4NTI4ODI0MDAyMTQ0Njk5MGI5ZTQxMTQwNzFhNGQ5MTA0OTg0YzE+IC9WIDIgPj4KZW5kb2JqCnhyZWYKMCA4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAw" +
    "MDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMDY0IDAwMDAwIG4gCjAwMDAwMDAxMDcgMDAwMDAgbiAKMDAwMDAwMDE2NiAwMDAwMCBuIAowMDAwMDAwMjkzIDAwMDAwIG4gCjAwMDAw" +
    "MDA0MDIgMDAwMDAgbiAKMDAwMDAwMDQ3MiAwMDAwMCBuIAp0cmFpbGVyIDw8IC9JbmZvIDIgMCBSIC9Sb290IDEgMCBSIC9TaXplIDggL0lEIFs8MzE0MTU5MjY1MzU4OTc5MzIz" +
    "ODQ2MjY0MzM4MzI3OTU+PDMxNDE1OTI2NTM1ODk3OTMyMzg0NjI2NDMzODMyNzk1Pl0gL0VuY3J5cHQgNyAwIFIgPj4Kc3RhcnR4cmVmCjY4MgolJUVPRgo=",
  aes128:
    "JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvUGFnZXMgMyAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1RpdGxlIDxiMDVjNThkNjQ0NGYzMDU3MzFh" +
    "ZDc3OTljOThiNmMwMDAyMTllMDVjYmJmZGZkN2VjODQxZmNhMjFmNzJmNWJmPiA+PgplbmRvYmoKMyAwIG9iago8PCAvQ291bnQgMSAvS2lkcyBbIDQgMCBSIF0gL1R5cGUgL1Bh" +
    "Z2VzID4+CmVuZG9iago0IDAgb2JqCjw8IC9Db250ZW50cyA1IDAgUiAvTWVkaWFCb3ggWyAwIDAgMjAwIDEwMCBdIC9QYXJlbnQgMyAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8" +
    "PCAvRiA2IDAgUiA+PiA+PiAvVHlwZSAvUGFnZSA+PgplbmRvYmoKNSAwIG9iago8PCAvTGVuZ3RoIDY0IC9GaWx0ZXIgL0ZsYXRlRGVjb2RlID4+CnN0cmVhbQp/OjM1zhLK0/o4" +
    "ZqQGzqkWwhZyGoJf/55v1baHvju8c50bctPvl4RHoyIFKRz73huJ+ZQTuZCD0wjXvnVfAymwZW5kc3RyZWFtCmVuZG9iago2IDAgb2JqCjw8IC9CYXNlRm9udCAvSGVsdmV0aWNh" +
    "IC9TdWJ0eXBlIC9UeXBlMSAvVHlwZSAvRm9udCA+PgplbmRvYmoKNyAwIG9iago8PCAvQ0YgPDwgL1N0ZENGIDw8IC9BdXRoRXZlbnQgL0RvY09wZW4gL0NGTSAvQUVTVjIgL0xl" +
    "bmd0aCAxNiA+PiA+PiAvRmlsdGVyIC9TdGFuZGFyZCAvTGVuZ3RoIDEyOCAvTyA8NTY2ZmE4NzNlZTMzYzc5N2NkM2I5MDRmZGFkZjgxNGFmYTM0ZGY5YTM4ZjZlZDQxYjk4NGUy" +
    "YzZkYTJhYTZmNT4gL09FIDw+IC9QIC0zMzkyIC9SIDQgL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvVSA8Yzc2ZTJkYmQ0OGY4MmMzYjkwNjBmZTE0OTg1Mjg4MjQwMDIxNDQ2" +
    "OTkwYjllNDExNDA3MWE0ZDkxMDQ5ODRjMT4gL1VFIDw+IC9WIDQgPj4KZW5kb2JqCnhyZWYKMCA4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAw" +
    "MDAwMDY0IDAwMDAwIG4gCjAwMDAwMDAxNTkgMDAwMDAgbiAKMDAwMDAwMDIxOCAwMDAwMCBuIAowMDAwMDAwMzQ1IDAwMDAwIG4gCjAwMDAwMDA0NzkgMDAwMDAgbiAKMDAwMDAw" +
    "MDU0OSAwMDAwMCBuIAp0cmFpbGVyIDw8IC9JbmZvIDIgMCBSIC9Sb290IDEgMCBSIC9TaXplIDggL0lEIFs8MzE0MTU5MjY1MzU4OTc5MzIzODQ2MjY0MzM4MzI3OTU+PDMxNDE1" +
    "OTI2NTM1ODk3OTMyMzg0NjI2NDMzODMyNzk1Pl0gL0VuY3J5cHQgNyAwIFIgPj4Kc3RhcnR4cmVmCjg2NQolJUVPRgo=",
  aes256:
    "JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvRXh0ZW5zaW9ucyA8PCAvQURCRSA8PCAvQmFzZVZlcnNpb24gLzEuNyAvRXh0ZW5zaW9uTGV2ZWwgOCA+PiA+PiAvUGFnZXMgMyAw" +
    "IFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1RpdGxlIDwwMjg0MzQyMmVkYWU2NDE5MGVkNWZhZjkxMzI0ZTEzNzEwZjdkMTUwNmI5Y2NjNzc1ODQzMTM5" +
    "MmNjODE2MDVmPiA+PgplbmRvYmoKMyAwIG9iago8PCAvQ291bnQgMSAvS2lkcyBbIDQgMCBSIF0gL1R5cGUgL1BhZ2VzID4+CmVuZG9iago0IDAgb2JqCjw8IC9Db250ZW50cyA1" +
    "IDAgUiAvTWVkaWFCb3ggWyAwIDAgMjAwIDEwMCBdIC9QYXJlbnQgMyAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRiA2IDAgUiA+PiA+PiAvVHlwZSAvUGFnZSA+PgplbmRv" +
    "YmoKNSAwIG9iago8PCAvTGVuZ3RoIDY0IC9GaWx0ZXIgL0ZsYXRlRGVjb2RlID4+CnN0cmVhbQp2zhs0t9QZqSuaon8KWPTeOZ9mNgOudcca6RkHwWnH4su3JnRUs025TaPbwZu/" +
    "FFyQRuiBna3+RmFy65nfzE8dZW5kc3RyZWFtCmVuZG9iago2IDAgb2JqCjw8IC9CYXNlRm9udCAvSGVsdmV0aWNhIC9TdWJ0eXBlIC9UeXBlMSAvVHlwZSAvRm9udCA+PgplbmRv" +
    "YmoKNyAwIG9iago8PCAvQ0YgPDwgL1N0ZENGIDw8IC9BdXRoRXZlbnQgL0RvY09wZW4gL0NGTSAvQUVTVjMgL0xlbmd0aCAzMiA+PiA+PiAvRmlsdGVyIC9TdGFuZGFyZCAvTGVu" +
    "Z3RoIDI1NiAvTyA8NmMzYTQ5N2ZlNWE4ZDkxZWZlM2ZiZWUwZjU4YmRhYzcxMGJmMTFhMGY4NTVmNmZkZWJmMDUyMzgwN2FkZGJjOWVkMDg2ZGYwN2RjZDQyZGZlNDdiNmEzMDAw" +
    "YTkyYmYwPiAvT0UgPDYxMGM2NDYxMWUzM2U0MjdkODYwNWE4ZjBjZDE3ZWQzNDgyOWQ5NjU3ZTZiNDc0YWVkMWNjMDJjOTAxNmNhZTM+IC9QIC0zMzkyIC9QZXJtcyA8ZDYwOWQ5" +
    "YTNmZDBlNTIyYTNmNjQzNjMzNDU1ZjUwN2Y+IC9SIDYgL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvVSA8NGI5OWRhNDNiZjZkM2E2ZDVkNTllYTA2N2IxODE0MGRkMTNmNDYw" +
    "ZjhlMTUwNGJhZDY1MzFjODJmNjA1ZmZlODA0ZjdiMDYzMGZhMWY1NDEzMjljYmZhMjExMmEyMjkzPiAvVUUgPDNjZGU1N2QxYzk0ZDI2MmFlZTVlZjFmY2U2ZmE5MjBhZjIxNjdi" +
    "MzJlNjdiMzJjYTQ2NDUwMzMxMTdkY2EzOWI+IC9WIDUgPj4KZW5kb2JqCnhyZWYKMCA4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMTMw" +
    "IDAwMDAwIG4gCjAwMDAwMDAyMjUgMDAwMDAgbiAKMDAwMDAwMDI4NCAwMDAwMCBuIAowMDAwMDAwNDExIDAwMDAwIG4gCjAwMDAwMDA1NDUgMDAwMDAgbiAKMDAwMDAwMDYxNSAw" +
    "MDAwMCBuIAp0cmFpbGVyIDw8IC9JbmZvIDIgMCBSIC9Sb290IDEgMCBSIC9TaXplIDggL0lEIFs8MzE0MTU5MjY1MzU4OTc5MzIzODQ2MjY0MzM4MzI3OTU+PDMxNDE1OTI2NTM1" +
    "ODk3OTMyMzg0NjI2NDMzODMyNzk1Pl0gL0VuY3J5cHQgNyAwIFIgPj4Kc3RhcnR4cmVmCjExNjUKJSVFT0YK",
};
const WITH_PASSWORD =
  "JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvRXh0ZW5zaW9ucyA8PCAvQURCRSA8PCAvQmFzZVZlcnNpb24gLzEuNyAvRXh0ZW5zaW9uTGV2ZWwgOCA+PiA+PiAvUGFnZXMgMyAw" +
  "IFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1RpdGxlIDwyYzMzYzJkYTk2OTZiNGVlODg5ZjQ4YmQ4ZDNlYWVjNDQwYTIwNTExZmMwMGVhMGZkOGQ5NmZm" +
  "N2ZjNWQ1YjkzPiA+PgplbmRvYmoKMyAwIG9iago8PCAvQ291bnQgMSAvS2lkcyBbIDQgMCBSIF0gL1R5cGUgL1BhZ2VzID4+CmVuZG9iago0IDAgb2JqCjw8IC9Db250ZW50cyA1" +
  "IDAgUiAvTWVkaWFCb3ggWyAwIDAgMjAwIDEwMCBdIC9QYXJlbnQgMyAwIFIgL1Jlc291cmNlcyA8PCAvRm9udCA8PCAvRiA2IDAgUiA+PiA+PiAvVHlwZSAvUGFnZSA+PgplbmRv" +
  "YmoKNSAwIG9iago8PCAvTGVuZ3RoIDY0IC9GaWx0ZXIgL0ZsYXRlRGVjb2RlID4+CnN0cmVhbQo3KKRXTl9O+hxw1kU4xGc2bxGsHzPof55S5AQXZJxCff1hr+Hi6SS+JCV/jEUm" +
  "NF+2BzU4eBqbmJ8oWbdrr5YJZW5kc3RyZWFtCmVuZG9iago2IDAgb2JqCjw8IC9CYXNlRm9udCAvSGVsdmV0aWNhIC9TdWJ0eXBlIC9UeXBlMSAvVHlwZSAvRm9udCA+PgplbmRv" +
  "YmoKNyAwIG9iago8PCAvQ0YgPDwgL1N0ZENGIDw8IC9BdXRoRXZlbnQgL0RvY09wZW4gL0NGTSAvQUVTVjMgL0xlbmd0aCAzMiA+PiA+PiAvRmlsdGVyIC9TdGFuZGFyZCAvTGVu" +
  "Z3RoIDI1NiAvTyA8MjRmY2FlZDMzZDUwZGFkNDhhMzhlOGUxNzliMzdmNGZhMzc3M2Y1NDI0MjMwYjM1YmFlNjA1ZTA4NWMyNjU4MTUwNDJiYWQ3MTgyY2QxMzg5ZTFhNmYyNzA2" +
  "YjAwZTA4PiAvT0UgPDAzMjhmNzUwNmZmMTBmNWZjMTg1OGNiYmQwOWVmOGEyMGFlNDJhYTc5MTRmMjQ4NTgyMDk5MWYzZDJiOWU3YzA+IC9QIC00IC9QZXJtcyA8Yzc2MGVlZmRk" +
  "YmFlOWFhYzQ4MmZlYTk0Y2Y2OThmNmQ+IC9SIDYgL1N0bUYgL1N0ZENGIC9TdHJGIC9TdGRDRiAvVSA8NTk0NjgzNmYzNWM1NzA0OTg4NWRiMjRkYjg5MjkyYzQ5NDA1ZDFjMTcy" +
  "YWZhYjNjOGQzMzlhMDU2ZDVkYjA4ZjAzNWI4MDg0YzQ4NWUzZjM3ZjQzOWU2NDE4YTJhYzc1PiAvVUUgPDlkMmNiMmVjMGQzZGE2ZDcwMDI1NzFmOTYxZjdmOGYwMGJjMzliNzQ3" +
  "YzNjNWVkZmQxOWQxNWU4MzliZTM3ZGI+IC9WIDUgPj4KZW5kb2JqCnhyZWYKMCA4CjAwMDAwMDAwMDAgNjU1MzUgZiAKMDAwMDAwMDAxNSAwMDAwMCBuIAowMDAwMDAwMTMwIDAw" +
  "MDAwIG4gCjAwMDAwMDAyMjUgMDAwMDAgbiAKMDAwMDAwMDI4NCAwMDAwMCBuIAowMDAwMDAwNDExIDAwMDAwIG4gCjAwMDAwMDA1NDUgMDAwMDAgbiAKMDAwMDAwMDYxNSAwMDAw" +
  "MCBuIAp0cmFpbGVyIDw8IC9JbmZvIDIgMCBSIC9Sb290IDEgMCBSIC9TaXplIDggL0lEIFs8MzE0MTU5MjY1MzU4OTc5MzIzODQ2MjY0MzM4MzI3OTU+PDMxNDE1OTI2NTM1ODk3" +
  "OTMyMzg0NjI2NDMzODMyNzk1Pl0gL0VuY3J5cHQgNyAwIFIgPj4Kc3RhcnR4cmVmCjExNjIKJSVFT0YK";
