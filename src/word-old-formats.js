import { TOO_LARGE } from "./formatting.js";
import { Phrase, say } from "./phrase.js";
import { FORMAT } from "./word-binary.js";
import { WordFormats } from "./word-formats.js";

// The formats of a .doc file as the elements that a .docx file has for them, so both show them in the same way.

const COLORS = [
  "auto",
  "000000",
  "0000FF",
  "00FFFF",
  "00FF00",
  "FF00FF",
  "FF0000",
  "FFFF00",
  "FFFFFF",
  "000080",
  "008080",
  "008000",
  "800080",
  "800000",
  "808000",
  "808080",
  "C0C0C0",
];
const HIGHLIGHTS = [
  "none",
  "black",
  "blue",
  "cyan",
  "green",
  "magenta",
  "red",
  "yellow",
  "white",
  "darkBlue",
  "darkCyan",
  "darkGreen",
  "darkMagenta",
  "darkRed",
  "darkYellow",
  "darkGray",
  "lightGray",
];
const UNDERLINES = {
  0: "none",
  1: "single",
  2: "words",
  3: "double",
  4: "dotted",
  6: "thick",
  7: "dash",
  9: "dotDash",
  10: "dotDotDash",
  11: "wave",
  20: "dottedHeavy",
  23: "dashedHeavy",
  25: "dashDotHeavy",
  26: "dashDotDotHeavy",
  27: "wavyHeavy",
  39: "dashLong",
  43: "wavyDouble",
  55: "dashLongHeavy",
};
const LINES = {
  0: "none",
  1: "single",
  3: "double",
  5: "hairline",
  6: "dotted",
  7: "dashed",
  8: "dotDash",
  9: "dotDotDash",
  10: "triple",
  20: "wave",
  21: "doubleWave",
};
const PATTERNS = {
  0: "clear",
  1: "solid",
  2: "pct5",
  3: "pct10",
  4: "pct20",
  5: "pct25",
  6: "pct30",
  7: "pct40",
  8: "pct50",
  9: "pct60",
  10: "pct70",
  11: "pct75",
  12: "pct80",
  13: "pct90",
};
const ALIGN = { 0: "left", 1: "center", 2: "right", 3: "both", 4: "distribute" };
const TABS = { 0: "left", 1: "center", 2: "right", 3: "decimal", 4: "bar" };
// The ones that Word puts on its own have a number. Their name can be in the language of the author.
const NAMES = {
  0: "Normal",
  29: "footnote text",
  30: "annotation text",
  31: "header",
  32: "footer",
  33: "index heading",
  35: "table of figures",
  38: "footnote reference",
  39: "annotation reference",
  40: "line number",
  41: "page number",
  42: "endnote reference",
  43: "endnote text",
  65: "Default Paragraph Font",
  85: "Hyperlink",
  86: "FollowedHyperlink",
};
for (let level = 1; level < 10; level++) {
  NAMES[level] = `heading ${level}`;
  NAMES[level + 9] = `index ${level}`;
  NAMES[level + 18] = `toc ${level}`;
}

// Each part of the text needs memory. This many are 100,000 paragraphs with ten formats each.
const MOST_PARTS = 1_000_000;

// What each code is in a .docx file. These can be the opposite of what the style says.
const TOGGLES = {
  0x0835: "b",
  0x0836: "i",
  0x0837: "strike",
  0x0838: "outline",
  0x0839: "shadow",
  0x083a: "smallCaps",
  0x083b: "caps",
  0x083c: "vanish",
  0x0854: "imprint",
  0x0858: "emboss",
  0x085c: "bCs",
  0x085d: "iCs",
  0x2a53: "dstrike",
};
const SWITCHES = { 0x085a: "rtl", 0x0882: "cs" };
const PARAGRAPH_SWITCHES = {
  0x2405: "keepLines",
  0x2406: "keepNext",
  0x2407: "pageBreakBefore",
  0x2431: "widowControl",
  0x2441: "bidi",
  0x246d: "contextualSpacing",
};
const FONTS = { 0x4a4f: "w:ascii", 0x4a50: "w:eastAsia", 0x4a51: "w:hAnsi", 0x4a5e: "w:cs" };
const STYLE_OF_WORDS = 0x4a30;
const NO_STYLE = 65;
const element = (name, attributes = {}, children = []) => ({ name: `w:${name}`, attributes, children });
const value = (name, text) => element(name, { "w:val": text instanceof Phrase ? text : `${text}` });
const isOn = (bytes) => (bytes[0] & 1) === 1;
const isSet = (format, code) => format.has(code) && isOn(format.get(code));

const BORDERS = [
  { side: "top", code: 0xc64e, old: 0x6424 },
  { side: "left", code: 0xc64f, old: 0x6425 },
  { side: "bottom", code: 0xc650, old: 0x6426 },
  { side: "right", code: 0xc651, old: 0x6427 },
];
const FIELD_SIGNS = { "\x13": "begin", "\x14": "separate", "\x15": "end" };

// `styles` has { id, name, isParagraph, parent, words, paragraph } for each style, by its number, with its changes of
// format.
export class OldWordFormats {
  #file;
  #styles;
  #fonts;
  #formats;
  #properties = new Map();
  #toggles = new Map();
  #parts = 0;

  constructor(file, styles, fonts, defaults) {
    this.#file = file;
    this.#styles = styles;
    this.#fonts = fonts;
    const known = styles.flatMap((style, index) => (style ? [this.#styleOf(style, index)] : []));
    const normal = element("rPr", {}, [element("rFonts", normalFonts(fonts, defaults))]);
    const all = [element("docDefaults", {}, [element("rPrDefault", {}, [normal])]), ...known];
    this.#formats = new WordFormats(undefined, [], element("styles", {}, all));
  }

  #styleOf(style, index) {
    const type = style.isParagraph ? "paragraph" : "character";
    return element("style", { "w:styleId": `${index}`, "w:type": type, "w:default": index === 0 ? "1" : "0" }, [
      value("name", NAMES[style.id] ?? (style.name || `without a name ${index}`)),
      ...(this.#styles[style.parent] ? [value("basedOn", style.parent)] : []),
      this.#paragraphOf(style.paragraph),
      this.#wordsOf(style.words, (code) => this.#toggle(style.parent, code)),
    ]);
  }

  // The paragraphs from one place to another, with the size of the pages of its sections if it is the main text.
  read(from, to, sections = []) {
    // The places where a section ends, with its data.
    const ends = new Map(sections.slice(0, -1).map(({ to: end, data }) => [end - 1, data]));
    // For each field that is open, `fields` says if this is still what it does, and not its result.
    const story = { ends, blocks: [], runs: [], fields: [] };
    let last;
    for (const run of this.#file.runs(from, to)) {
      if (this.#parts > MOST_PARTS) return;
      this.#readRun(run, story);
      last = run;
    }
    if (story.runs.length > 0 && last) this.#endParagraph(story, last.paragraphAt(last.text.length - 1), to);
    if (sections.length > 0) story.blocks.push(this.#pageOf(sections.at(-1).data));
    this.#formats.read(element("body", {}, story.blocks));
  }

  #readRun({ text, at, format, paragraphAt }, story) {
    const isShown = !isSet(format, FORMAT.deleted) && !format.has(FORMAT.symbol);
    let start = 0;
    let properties;
    const addWords = (end) => {
      const letters = readable(text.slice(start, end));
      if (!letters || !isShown) return;
      properties ??= this.#wordsAt(format, paragraphAt(start));
      this.#parts++;
      const name = story.fields.includes(true) ? "instrText" : "t";
      story.runs.push(element("r", {}, [properties, element(name, {}, [letters])]));
    };
    for (const { index, 0: sign } of text.matchAll(/[\r\x07\x0c\x13-\x15]/g)) {
      if (sign === "\x0c" && !story.ends.has(at + index)) continue;
      addWords(index);
      start = index + 1;
      if (FIELD_SIGNS[sign]) readFieldSign(FIELD_SIGNS[sign], story);
      else {
        this.#endParagraph(story, paragraphAt(index), at + index);
        // The formats of the next words can depend on the style of another paragraph.
        properties = undefined;
      }
    }
    addWords(text.length);
  }

  #endParagraph(story, { style, format }, at) {
    const id = format.get(FORMAT.style)?.readUInt16LE(0) ?? style;
    const properties = this.#paragraphOf(format, isInList(format, this.#styles[id]));
    const page = story.ends.has(at) ? [this.#pageOf(story.ends.get(at))] : [];
    const children = [value("pStyle", id), ...properties.children, ...page];
    const paragraph = element("p", {}, [{ ...properties, children }, ...story.runs]);
    const isInTable = isSet(format, FORMAT.inTable) || format.has(FORMAT.depth);
    story.blocks.push(isInTable ? element("tbl", {}, [paragraph]) : paragraph);
    story.runs = [];
  }

  lines() {
    return this.#parts > MOST_PARTS ? [TOO_LARGE] : this.#formats.lines();
  }

  #wordsAt(format, { style, format: ofParagraph }) {
    const id = ofParagraph.get(FORMAT.style)?.readUInt16LE(0) ?? style;
    const named = format.get(STYLE_OF_WORDS)?.readUInt16LE(0);
    const isStyle = this.#styles[named]?.isParagraph === false && this.#styles[named].id !== NO_STYLE;
    const own = isStyle ? named : undefined;
    const key = [id, ...[...format].map(([code, bytes]) => `${code} ${bytes.toString("latin1")}`)].join("\n");
    if (!this.#properties.has(key)) {
      const base = (code) => this.#toggle(id, code) !== (own !== undefined && this.#toggle(own, code));
      const { children, ...rest } = this.#wordsOf(format, base);
      this.#properties.set(key, {
        ...rest,
        children: own === undefined ? children : [value("rStyle", own), ...children],
      });
    }
    return this.#properties.get(key);
  }

  // If a style is, for example, bold, because of it or of the ones it is based on. The limit is for loops.
  #toggle(id, code, steps = 0) {
    const style = this.#styles[id];
    if (!style || steps > 20) return false;
    const key = `${id} ${code}`;
    if (!this.#toggles.has(key)) {
      const base = () => this.#toggle(style.parent, code, steps + 1);
      this.#toggles.set(key, turned(style.words.get(code), base));
    }
    return this.#toggles.get(key);
  }

  #wordsOf(format, base) {
    const found = [];
    const fonts = {};
    for (const [code, bytes] of format) {
      if (TOGGLES[code]) found.push(value(TOGGLES[code], turned(bytes, () => base(code)) ? 1 : 0));
      else if (SWITCHES[code]) found.push(value(SWITCHES[code], bytes[0] & 1));
      else if (FONTS[code]) {
        const font = this.#fonts[bytes.readUInt16LE(0)];
        if (font) fonts[FONTS[code]] = font;
      }
    }
    if (Object.keys(fonts).length > 0) found.push(element("rFonts", fonts));
    const read = (code, name, show) => {
      if (format.has(code)) found.push(value(name, show(format.get(code))));
    };
    read(0x4a43, "sz", (bytes) => bytes.readUInt16LE(0));
    read(0x4a61, "szCs", (bytes) => bytes.readUInt16LE(0));
    read(0x2a3e, "u", ([kind]) => UNDERLINES[kind] ?? say`of kind ${kind}`);
    if (format.has(0x6870)) read(0x6870, "color", colorOf);
    else read(0x2a42, "color", ([index]) => COLORS[index] ?? "auto");
    read(0x2a0c, "highlight", ([index]) => HIGHLIGHTS[index] ?? "none");
    read(0x2a48, "vertAlign", ([kind]) => ["baseline", "superscript", "subscript"][kind] ?? "baseline");
    read(0x8840, "spacing", (bytes) => bytes.readInt16LE(0));
    read(0x4845, "position", (bytes) => bytes.readInt16LE(0));
    read(0x4852, "w", (bytes) => bytes.readUInt16LE(0));
    const shade = shadeOf(format.get(0xca71), format.get(0x4866));
    if (shade) found.push(shade);
    return element("rPr", {}, found);
  }

  #paragraphOf(format, isList = false) {
    const found = [];
    for (const [code, bytes] of format) {
      if (PARAGRAPH_SWITCHES[code]) found.push(value(PARAGRAPH_SWITCHES[code], bytes[0] & 1));
    }
    const first = (...codes) => codes.map((code) => format.get(code)).find((bytes) => bytes !== undefined);
    const align = first(0x2461, 0x2403)?.[0];
    if (align !== undefined) found.push(value("jc", ALIGN[align] ?? say`of kind ${align}`));
    const right = first(0x845d, 0x840e);
    // Word also writes the ones of the list, which are not of the paragraph.
    const left = isList ? undefined : first(0x845e, 0x840f);
    const start = isList ? undefined : first(0x8460, 0x8411);
    found.push(...withAttributes("ind", indentsOf(left, right, start)));
    found.push(...withAttributes("spacing", spacingOf(format)));
    if (format.has(0x2640)) found.push(value("outlineLvl", format.get(0x2640)[0]));
    const shade = shadeOf(format.get(0xc64d), format.get(0x442d));
    if (shade) found.push(shade);
    const sides = BORDERS.map(({ side, code, old }) => borderOf(side, format.get(code), format.get(old))).filter(
      Boolean,
    );
    if (sides.length > 0) found.push(element("pBdr", {}, sides));
    const tabs = [...tabsOf(format.get(0xc60d), 2), ...tabsOf(format.get(0xc615), 4)];
    if (tabs.length > 0) found.push(element("tabs", {}, tabs));
    return element("pPr", {}, found);
  }

  #pageOf(data) {
    const format = this.#file.section(data);
    const read = (code, other) => `${format.get(code)?.readInt16LE(0) ?? other}`;
    const margins = {
      "w:top": read(0x9023, 1440),
      "w:bottom": read(0x9024, 1440),
      "w:left": read(0xb021, 1800),
      "w:right": read(0xb022, 1800),
      "w:gutter": read(0xb025, 0),
      "w:header": read(0xb017, 720),
      "w:footer": read(0xb018, 720),
    };
    const number = format.get(0x7044)?.readUInt32LE(0) ?? format.get(0x501c)?.readUInt16LE(0) ?? 0;
    const numbers = isSet(format, 0x3011) ? [element("pgNumType", { "w:start": `${number}` })] : [];
    return element("sectPr", {}, [
      element("pgSz", { "w:w": read(0xb01f, 12_240), "w:h": read(0xb020, 15_840) }),
      element("pgMar", margins),
      element("cols", { "w:num": `${Number(read(0x500b, 0)) + 1}` }),
      ...numbers,
      value("titlePg", isSet(format, 0x300a) ? 1 : 0),
    ]);
  }
}

// The text of some letters without the signs that Word has among them.
const readable = (letters) =>
  letters
    .replace(/[\x0b\x0c\x0e]/g, " ")
    .replaceAll("\x1e", "\u2011")
    .replace(/[\0-\x1f]/g, "");

function readFieldSign(kind, { fields, runs }) {
  if (kind === "begin") fields.push(true);
  else if (kind === "separate" && fields.length > 0) fields[fields.length - 1] = false;
  else fields.pop();
  runs.push(element("r", {}, [element("fldChar", { "w:fldCharType": kind })]));
}

// 0x80 is what the style says, and 0x81 the opposite.
function turned(bytes, base) {
  if (!bytes || bytes[0] === 0x80) return base();
  return bytes[0] === 0x81 ? !base() : bytes[0] !== 0;
}

// The fonts of the words that do not say any, for each kind of letters.
function normalFonts(fonts, defaults) {
  const found = {};
  for (const [index, slot] of ["w:ascii", "w:eastAsia", "w:hAnsi"].entries()) {
    const font = fonts[defaults[index]];
    if (font) found[slot] = font;
  }
  return found;
}

function isInList(format, style) {
  const list = format.get(FORMAT.list)?.readUInt16LE(0) ?? style?.list ?? 0;
  return list > 0 && list <= 0x7ff;
}

const withAttributes = (name, attributes) => (Object.keys(attributes).length > 0 ? [element(name, attributes)] : []);

function indentsOf(left, right, start) {
  const indents = {};
  if (left) indents["w:left"] = `${left.readInt16LE(0)}`;
  if (right) indents["w:right"] = `${right.readInt16LE(0)}`;
  const size = start?.readInt16LE(0);
  if (size !== undefined) indents[size < 0 ? "w:hanging" : "w:firstLine"] = `${Math.abs(size)}`;
  return indents;
}

function spacingOf(format) {
  const spacing = {};
  if (format.has(0xa413)) spacing["w:before"] = `${format.get(0xa413).readUInt16LE(0)}`;
  if (format.has(0xa414)) spacing["w:after"] = `${format.get(0xa414).readUInt16LE(0)}`;
  if (format.has(0x245b)) spacing["w:beforeAutospacing"] = `${format.get(0x245b)[0] & 1}`;
  if (format.has(0x245c)) spacing["w:afterAutospacing"] = `${format.get(0x245c)[0] & 1}`;
  const line = format.get(0x6412);
  if (!line) return spacing;
  const height = line.readInt16LE(0);
  const isMultiple = line.readInt16LE(2) === 1;
  // Zero is a line of the height of its letters.
  spacing["w:line"] = `${Math.abs(height) || 240}`;
  if (isMultiple || height === 0) spacing["w:lineRule"] = "auto";
  else spacing["w:lineRule"] = height < 0 ? "exact" : "atLeast";
  return spacing;
}

// Red, green, blue and if it is the one of the system.
const colorOf = (bytes) => (bytes[3] === 0xff ? "auto" : bytes.toString("hex", 0, 3).toUpperCase());

function shadeOf(bytes, old) {
  if (bytes?.length >= 11) {
    const pattern = bytes.readUInt16LE(9);
    return element("shd", {
      "w:val": pattern === 0xffff ? "nil" : patternOf(pattern),
      "w:color": colorOf(bytes.subarray(1, 5)),
      "w:fill": colorOf(bytes.subarray(5, 9)),
    });
  }
  if (!old) return undefined;
  const all = old.readUInt16LE(0);
  if (all === 0xffff) return element("shd", { "w:val": "nil" });
  return element("shd", {
    "w:val": patternOf(all >> 10),
    "w:color": COLORS[all & 31] ?? "auto",
    "w:fill": COLORS[(all >> 5) & 31] ?? "auto",
  });
}

const patternOf = (number) => PATTERNS[number] ?? say`pattern ${number}`;

function borderOf(side, bytes, old) {
  if (bytes?.length >= 9) return border(side, bytes[6], bytes[5], colorOf(bytes.subarray(1, 5)), bytes[7]);
  return old && border(side, old[1], old[0], COLORS[old[2]] ?? "auto", old[3]);
}

function border(side, kind, size, color, space) {
  if (kind === 0 || kind === 0xff) return element(side, { "w:val": "none" });
  return element(side, {
    "w:val": LINES[kind] ?? say`${say`line`} ${kind}`,
    "w:sz": `${size}`,
    "w:color": color,
    "w:space": `${space & 31}`,
  });
}

// The places to take away, with 2 bytes or 4 for each, and then the ones to add, with the kind of each.
function tabsOf(bytes, size) {
  if (!bytes || bytes.length < 3) return [];
  const removed = bytes[1];
  const start = 2 + removed * size;
  const added = bytes[start] ?? 0;
  if (start + 1 + added * 3 > bytes.length) return [];
  const tabs = [];
  for (let index = 0; index < removed; index++)
    tabs.push(element("tab", { "w:pos": `${bytes.readInt16LE(2 + index * 2)}`, "w:val": "clear" }));
  for (let index = 0; index < added; index++) {
    const kind = bytes[start + 1 + added * 2 + index] & 7;
    tabs.push(
      element("tab", { "w:pos": `${bytes.readInt16LE(start + 1 + index * 2)}`, "w:val": TABS[kind] ?? "left" }),
    );
  }
  return tabs;
}
