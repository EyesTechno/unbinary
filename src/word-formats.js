import { Formatting, quote } from "./formatting.js";
import { Unreadable } from "./limits.js";
import { child, contents, readOfficeTree } from "./office.js";
import { borders, inPoints, isOn, line, points } from "./word-styles.js";

// The styles that Word puts on its own. Their names are in English in every language.
const AUTOMATIC =
  /^(list paragraph|header|footer|(foot|end)note (text|reference)|annotation .*|(followed)?hyperlink|page number|line number|placeholder text|toc heading|balloon text)$/i;
// Word writes these paragraphs again, with formats of its own.
const WRITTEN_BY_WORD = /^(toc \d|table of figures|index \d)$/i;
const HEADING = /^heading [1-9]$/i;
const COMMON_TABLES = /^(normal table|table grid)$/i;
const DELETED = new Set(["w:del", "w:moveFrom"]);
const SKIP = new Set(["w:pPr", "w:rPr", "w:tblPr", "w:tcPr", "w:trPr", "w:sectPr", "w:sdtPr", "w:instrText", "w:delInstrText"]);

// What an element of the file says about the text, and what is the case if nothing does.
const SWITCHES = {
  bold: "b", csBold: "bCs", italic: "i", csItalic: "iCs", strikethrough: "strike", "double strikethrough": "dstrike", "all caps": "caps",
  "small caps": "smallCaps", hidden: "vanish", outline: "outline", shadow: "shadow", embossed: "emboss", engraved: "imprint", rtl: "rtl", cs: "cs",
};
// If a style of a paragraph and one of its words both say these, they undo each other.
const TOGGLES = ["bold", "csBold", "italic", "csItalic", "strikethrough", "all caps", "small caps", "hidden", "outline", "shadow", "embossed", "engraved"];
const PARAGRAPH_SWITCHES = {
  close: "contextualSpacing", next: "keepNext", together: "keepLines", pageBreak: "pageBreakBefore", widow: "widowControl", bidi: "bidi",
};
const TEXT_DEFAULTS = {
  ascii: "Times New Roman", hAnsi: "Times New Roman", eastAsia: "Times New Roman", csFont: "Times New Roman", size: "10 pt", csSize: "10 pt",
  underline: "none", color: "000000", highlight: "none", shade: "none", script: "baseline", spacing: "0 pt", position: "0 pt", scale: "100",
};
const PARAGRAPH_DEFAULTS = {
  align: "left", left: "0 pt", right: "0 pt", first: "first line 0 pt", before: "0 pt", after: "0 pt", line: "240", rule: "auto", fill: "none",
  borders: "no border", tabs: new Map(), widow: true, outline: "none",
};

// The kinds of format in the order to show them, each with what it depends on and its text.
const PARAGRAPH = {
  table: [],
  cell: [],
  style: [],
  align: [["align"], ({ align, bidi }) => `align ${(bidi && { left: "right", right: "left" }[align]) || align}`],
  bidi: [["bidi"], ({ bidi }) => (bidi ? "right to left" : "left to right")],
  left: [["left"], ({ left }) => `indent left ${left}`],
  right: [["right"], ({ right }) => `indent right ${right}`],
  first: [["first"], ({ first }) => first],
  before: [["before"], ({ before }) => `space before ${before}`],
  after: [["after"], ({ after }) => `space after ${after}`],
  line: [["line", "rule"], (all) => line(all.line, { "w:lineRule": all.rule })],
  close: [["close"], ({ close }) => `${close ? "no " : ""}space between paragraphs of this style`],
  borders: [["borders"], (all) => all.borders],
  fill: [["fill"], ({ fill }) => (fill === "none" ? "no fill" : `fill ${fill}`)],
  tabs: [["tabs"], ({ tabs }) => tabsText(tabs)],
  outline: [["outline"], ({ outline }) => (outline === "none" ? "no outline level" : `outline level ${outline}`)],
  next: [["next"], ({ next }) => `${next ? "" : "not "}keep with next`],
  together: [["together"], ({ together }) => `${together ? "" : "not "}keep lines together`],
  pageBreak: [["pageBreak"], ({ pageBreak }) => `${pageBreak ? "" : "no "}page break before`],
  widow: [["widow"], ({ widow }) => `${widow ? "" : "not "}widow control`],
};
const onOff = (name) => [[name], (all) => (all[name] ? name : `not ${name}`)];
const TEXT = {
  character: [],
  font: [["ascii"], ({ ascii }) => `font ${ascii}`],
  eastAsia: [["eastAsia"], ({ eastAsia }) => `eastAsia font ${eastAsia}`],
  size: [["size"], ({ size }) => size],
  bold: onOff("bold"),
  italic: onOff("italic"),
  underline: [["underline"], ({ underline }) => (underline === "none" ? "not underlined" : `underline ${underline}`)],
  strikethrough: onOff("strikethrough"),
  double: onOff("double strikethrough"),
  script: [["script"], ({ script }) => (script === "baseline" ? "not superscript or subscript" : script)],
  color: [["color"], ({ color }) => `color ${color}`],
  highlight: [["highlight"], ({ highlight }) => (highlight === "none" ? "no highlight" : `highlight ${highlight}`)],
  shade: [["shade"], ({ shade }) => (shade === "none" ? "no fill" : `fill ${shade}`)],
  caps: onOff("all caps"),
  small: onOff("small caps"),
  hidden: onOff("hidden"),
  spacing: [["spacing"], ({ spacing }) => `letter spacing ${spacing}`],
  position: [["position"], ({ position }) => `raised ${position}`],
  scale: [["scale"], ({ scale }) => `width ${scale}%`],
  outlined: onOff("outline"),
  shadow: onOff("shadow"),
  embossed: onOff("embossed"),
  engraved: onOff("engraved"),
};
// Scripts such as Arabic have their own font, size, bold and italic.
const COMPLEX = { ascii: "csFont", size: "csSize", bold: "csBold", italic: "csItalic" };

const EAST_ASIAN = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\ud840-\ud8bf]/;
// Word takes the font of signs and emojis from what is next to them, or from one that has them.
const ANY_FONT = /[\s\u2000-\u2bff\ud83c-\ud83e\ufe00-\ufe0f]/;

// Fields with a number that Word counts again.
const NUMBER = /^\s*(page|numpages|sectionpages)\b/i;

// What is in the text without being letters.
const SIGNS = { "w:tab": " ", "w:br": " ", "w:cr": " ", "w:noBreakHyphen": "\u2011" };

const valuesOf = (run, name) => run.children.filter((item) => item.name === name).flatMap(({ children }) => children).join("");
const valueOf = (element, name) => child(element, name)?.attributes["w:val"];

// The formats that are not in a style, and the size and margins of the pages.
export class WordFormats {
  #styles = new Map();
  #normal;
  #fonts;
  #indents;
  #defaults;
  // What was read already, because most of the text has the same few formats.
  #bases = new Map();
  #tables = new Map();
  #runFormats = new Map();
  #formats = new Map();
  #ids = new Map();
  #found = new Formatting({ paragraph: Object.keys(PARAGRAPH), text: Object.keys(TEXT), everywhere: ["style"] });
  #pages = [];
  #first;

  constructor(zip, links, stylesRoot) {
    this.#fonts = readThemeFonts(readPart(zip, links, "theme"));
    this.#indents = readIndents(readPart(zip, links, "numbering"));
    for (const style of stylesRoot.children) {
      if (style.name !== "w:style") continue;
      const { "w:styleId": id, "w:type": type = "paragraph", "w:default": normal = "0" } = style.attributes;
      this.#styles.set(id, style);
      if (type === "paragraph" && !["0", "false", "off"].includes(normal)) this.#normal ??= id;
    }
    const defaults = child(stylesRoot, "w:docDefaults");
    this.#defaults = {
      text: { ...TEXT_DEFAULTS, ...readText(child(child(defaults, "w:rPrDefault"), "w:rPr"), this.#fonts) },
      paragraph: merge(PARAGRAPH_DEFAULTS, readParagraph(child(child(defaults, "w:pPrDefault"), "w:pPr"))),
    };
  }

  // Reads one of the parts with text, such as a header, or the body of the document.
  read(root) {
    this.#blocks(root, {});
    this.#found.end();
  }

  lines() {
    return [...this.#pages.map(({ line: text }) => text), ...this.#found.lines()];
  }

  #blocks(element, context) {
    for (const item of contents(element, SKIP)) this.#block(item, context);
    // The one of the last section. The others are in their last paragraph.
    this.#page(child(element, "w:sectPr"));
  }

  #block(item, context) {
    if (item.name === "w:p") this.#paragraph(item, context);
    else if (item.name === "w:tbl") this.#blocks(item, { table: this.#table(valueOf(child(item, "w:tblPr"), "w:tblStyle")) });
    else if (item.name === "w:tc") this.#blocks(item, { ...context, cell: shade(child(child(item, "w:tcPr"), "w:shd")) });
    else if (!DELETED.has(item.name)) this.#blocks(item, context);
  }

  #paragraph(element, { table, cell }) {
    const properties = child(element, "w:pPr");
    const named = valueOf(properties, "w:pStyle");
    const id = this.#styles.has(named) ? named : this.#normal;
    const name = this.#nameOf(id) ?? "Normal";
    const runs = [];
    const boxes = [];
    this.#runs(element, runs, boxes, { open: [] });
    this.#first ??= runs.map(({ text }) => text).join("").trim() || undefined;

    if (!WRITTEN_BY_WORD.test(name)) {
      const list = child(properties, "w:numPr");
      const base = this.#base(id, table, list && `${valueOf(list, "w:numId")} ${valueOf(list, "w:ilvl") ?? 0}`);
      const { own, says } = compare(PARAGRAPH, base.paragraph, readParagraph(properties), table?.varies);
      if (table?.name && !COMMON_TABLES.test(table.name)) own.table = `table style ${table.name}`;
      if (cell && cell !== "none") own.cell = `cell fill ${cell}`;
      if (id !== this.#normal) own.style = `style ${name}`;
      says.style = `style ${name}`;
      // Headings have their own sign in the text.
      const isAutomatic = AUTOMATIC.test(name) || this.#isHeading(id);
      this.#found.add({
        group: table ? `${name} (tables)` : name,
        own,
        style: (key) => says[key],
        skip: isAutomatic ? new Set(["style"]) : undefined,
        pieces: runs.flatMap((run) => this.#pieces(run, base.text, table?.varies)),
      });
    }
    for (const box of boxes) this.#block(box, {});
    this.#page(child(properties, "w:sectPr"));
  }

  // The text with its formats, and the paragraphs and tables of text boxes, which go after this one.
  #runs(element, runs, boxes, fields, properties) {
    for (const item of contents(element, SKIP)) {
      const { name, attributes } = item;
      const text = name === "w:t" ? item.children.join("") : SIGNS[name];
      if (name === "w:p" || name === "w:tbl") boxes.push(item);
      else if (text !== undefined) {
        const filled = fields.open.find((field) => NUMBER.test(field.code));
        if (!filled) runs.push({ text, properties });
        else if (!filled.isShown) runs.push({ text: "[number]", properties });
        if (filled) filled.isShown = true;
      } else if (name === "w:fldChar") {
        if (attributes["w:fldCharType"] === "begin") fields.open.push({ code: "" });
        else if (attributes["w:fldCharType"] === "end") fields.open.pop();
      } else if (name === "w:fldSimple") {
        fields.open.push({ code: attributes["w:instr"] ?? "" });
        this.#runs(item, runs, boxes, fields, properties);
        fields.open.pop();
      } else if (!DELETED.has(name) && !name.startsWith("m:")) {
        if (name === "w:r" && fields.open.length > 0) fields.open.at(-1).code += valuesOf(item, "w:instrText");
        this.#runs(item, runs, boxes, fields, name === "w:r" ? child(item, "w:rPr") : properties);
      }
    }
  }

  #pieces({ text, properties }, base, varies) {
    const id = `${this.#idOf(base)} ${this.#idOf(varies)} ${signature(properties)}`;
    if (!this.#runFormats.has(id)) this.#runFormats.set(id, this.#runFormat(properties, base, varies));
    const { isComplex, isSame, ...formats } = this.#runFormats.get(id);
    if (isComplex) return [{ text, format: formats.complex, skip: LATIN }];
    return cutByFont(text, isSame).map(({ kind, text: part }) => ({
      text: part,
      format: kind === "other" ? formats.other : formats.latin,
      skip: { any: NO_FONT, asian: ASIAN }[kind] ?? LATIN,
    }));
  }

  // The formats of some words, for each kind of letters.
  #runFormat(properties, base, varies) {
    const id = valueOf(properties, "w:rStyle");
    const name = this.#nameOf(id);
    const named = name === undefined ? {} : this.#chain(id, { text: {}, paragraph: {} }).text;
    const inherited = { ...base, ...named };
    for (const key of TOGGLES) if (named[key]) inherited[key] = !base[key];
    const direct = readText(properties, this.#fonts);
    const { rtl, cs, ascii, hAnsi } = { ...inherited, ...direct };
    const read = (names) => {
      const { own, says } = compare(TEXT, swap(inherited, names), swap(direct, names), varies);
      if (name !== undefined && !AUTOMATIC.test(name)) own.character = `style ${name}`;
      // If the style of these words says it, nobody took a format away.
      const byStyle = swap(named, names);
      for (const [key, [facts]] of Object.entries(TEXT)) if (facts?.some((fact) => fact in byStyle)) delete says[key];
      const content = JSON.stringify([own, says]);
      if (!this.#formats.has(content)) this.#formats.set(content, { own, style: (key) => says[key] });
      return this.#formats.get(content);
    };
    if (rtl || cs) return { isComplex: true, complex: read(COMPLEX) };
    return { isSame: ascii === hAnsi, latin: read({}), other: read({ ascii: "hAnsi" }) };
  }

  // A number for an object, to use it in a key.
  #idOf(object) {
    if (!this.#ids.has(object)) this.#ids.set(object, this.#ids.size);
    return this.#ids.get(object);
  }

  #nameOf(id) {
    return this.#styles.has(id) ? (valueOf(this.#styles.get(id), "w:name") ?? id) : undefined;
  }

  // A style and the ones it is based on. The limit is for loops.
  #family(id) {
    const styles = [];
    let style = this.#styles.get(id);
    while (style && styles.length < 20) {
      styles.push(style);
      style = this.#styles.get(valueOf(style, "w:basedOn"));
    }
    return styles;
  }

  #isHeading(id) {
    return this.#family(id).some((style) => HEADING.test(valueOf(style, "w:name")));
  }

  // What a style says over what was there before.
  #chain(id, start) {
    let { text, paragraph } = start;
    for (const style of this.#family(id).reverse()) {
      const properties = child(style, "w:pPr");
      const list = child(properties, "w:numPr");
      const indent = list && this.#indents.get(`${valueOf(list, "w:numId")} ${valueOf(list, "w:ilvl") ?? 0}`);
      text = { ...text, ...readText(child(style, "w:rPr"), this.#fonts) };
      paragraph = merge({ ...paragraph, ...indent }, readParagraph(properties));
    }
    return { text, paragraph };
  }

  #base(id, table, list) {
    const key = `${id}\n${table?.id}\n${list}`;
    if (!this.#bases.has(key)) {
      const { text, paragraph } = this.#chain(id, table ?? this.#defaults);
      this.#bases.set(key, { text, paragraph: { ...paragraph, ...this.#indents.get(list) } });
    }
    return this.#bases.get(key);
  }

  // A table style says formats for all its cells, and others for some of them, such as the first row.
  #table(id) {
    if (!this.#tables.has(id)) this.#tables.set(id, this.#readTable(id));
    return this.#tables.get(id);
  }

  #readTable(id) {
    const varies = new Set();
    for (const style of this.#family(id)) {
      for (const part of style.children) {
        if (part.name !== "w:tblStylePr") continue;
        const facts = { ...readText(child(part, "w:rPr"), this.#fonts), ...readParagraph(child(part, "w:pPr")) };
        for (const fact of Object.keys(facts)) varies.add(fact);
      }
    }
    return { id, name: this.#nameOf(id), varies, ...this.#chain(id, this.#defaults) };
  }

  #page(section) {
    if (!section) return;
    const text = pageText(section);
    const first = this.#first;
    this.#first = undefined;
    if (!text || this.#pages.at(-1)?.text === text) return;
    this.#pages.push({ text, line: this.#pages.length > 0 && first ? `Page from ${quote(first)}: ${text}` : `Page: ${text}` });
  }
}

// The texts of the formats that are not the ones of the style. If the style says one thing for each part of a table, which are
// in `varies`, it is not known, so it shows all.
function compare(kinds, base, direct, varies) {
  const all = merge(base, direct);
  const own = {};
  const says = {};
  for (const [key, [facts, show]] of Object.entries(kinds)) {
    if (!show) continue;
    says[key] = show(base);
    const isKnown = !facts.some((fact) => fact in direct && varies?.has(fact));
    if (facts.some((fact) => fact in direct) && (!isKnown || show(all) !== says[key])) own[key] = show(all);
  }
  return { own, says };
}

// Later ones win, but a list of tabs only adds to the one before.
function merge(before, after) {
  if (!after.tabs) return { ...before, ...after };
  const tabs = new Map([...(before.tabs ?? []), ...after.tabs].filter(([at]) => after.tabs.get(at) !== "clear"));
  return { ...before, ...after, tabs };
}

// "tab at 36 pt, 72 pt, right tab at 451 pt"
function tabsText(tabs) {
  const kinds = new Map();
  for (const [at, kind] of tabs) kinds.set(kind, [...(kinds.get(kind) ?? []), at]);
  return [...kinds].map(([kind, places]) => `${kind === "left" ? "" : `${kind} `}tab at ${places.join(", ")}`).join(", ") || "no tabs";
}

function swap(facts, names) {
  const swapped = { ...facts };
  for (const [name, other] of Object.entries(names)) {
    delete swapped[name];
    if (other in facts) swapped[name] = facts[other];
  }
  return swapped;
}

function readText(element, themeFonts) {
  const facts = {};
  if (!element) return facts;
  const value = (name) => valueOf(element, `w:${name}`);
  const set = (name, found, text = found) => {
    if (found !== undefined) facts[name] = text;
  };
  const fonts = child(element, "w:rFonts")?.attributes ?? {};
  for (const [slot, fact] of [["ascii", "ascii"], ["hAnsi", "hAnsi"], ["eastAsia", "eastAsia"], ["cs", "csFont"]]) {
    const theme = fonts[slot === "cs" ? "w:cstheme" : `w:${slot}Theme`];
    set(fact, theme === undefined ? fonts[`w:${slot}`] : (themeFonts[theme] ?? `${theme} (theme)`));
  }
  for (const [name, tag] of Object.entries(SWITCHES)) {
    const found = child(element, `w:${tag}`);
    if (found) facts[name] = isOn(found);
  }
  set("size", value("sz"), points(value("sz"), 2));
  set("csSize", value("szCs"), points(value("szCs"), 2));
  set("underline", child(element, "w:u") && (value("u") ?? "single"));
  // Black, unless the background is dark.
  set("color", value("color"), value("color") === "auto" ? "000000" : value("color")?.toUpperCase());
  set("highlight", value("highlight"));
  set("shade", shade(child(element, "w:shd")));
  set("script", value("vertAlign"));
  set("spacing", value("spacing"), points(value("spacing"), 20));
  set("position", value("position"), points(value("position"), 2));
  set("scale", value("w"), value("w")?.replace("%", ""));
  return facts;
}

const ALIGN = { start: "left", end: "right", both: "justify" };

function readParagraph(element) {
  const facts = {};
  if (!element) return facts;
  const set = (name, found, text = found) => {
    if (found !== undefined) facts[name] = text;
  };
  const align = valueOf(element, "w:jc");
  set("align", align, ALIGN[align] ?? align);
  Object.assign(facts, readIndent(child(element, "w:ind")));
  const spacing = child(element, "w:spacing")?.attributes ?? {};
  for (const side of ["before", "after"]) {
    const isAuto = ["1", "true", "on"].includes(spacing[`w:${side}Autospacing`]);
    set(side, isAuto ? "auto" : spacing[`w:${side}`], isAuto ? "auto" : points(spacing[`w:${side}`], 20));
  }
  set("line", spacing["w:line"]);
  if (facts.line) facts.rule = spacing["w:lineRule"] ?? "auto";
  for (const [name, tag] of Object.entries(PARAGRAPH_SWITCHES)) {
    const found = child(element, `w:${tag}`);
    if (found) facts[name] = isOn(found);
  }
  const sides = child(element, "w:pBdr");
  if (sides) facts.borders = borders(sides).filter((text) => !text.endsWith(" none")).join(", ") || "no border";
  set("fill", shade(child(element, "w:shd")));
  const level = valueOf(element, "w:outlineLvl");
  set("outline", level, Number(level) > 8 ? "none" : `${Number(level) + 1}`);
  const tabs = child(element, "w:tabs")?.children.filter(({ name }) => name === "w:tab");
  if (tabs) facts.tabs = new Map(tabs.map(({ attributes }) => [points(attributes["w:pos"], 20), attributes["w:val"]]));
  return facts;
}

function readIndent(element) {
  const facts = {};
  if (!element) return facts;
  const { "w:start": start, "w:left": left = start, "w:end": end, "w:right": right = end, "w:hanging": hanging, "w:firstLine": first } = element.attributes;
  if (left !== undefined) facts.left = points(left, 20);
  if (right !== undefined) facts.right = points(right, 20);
  if (hanging !== undefined && hanging !== "0") facts.first = `hanging ${points(hanging, 20)}`;
  else if (first !== undefined || hanging !== undefined) facts.first = `first line ${points(first ?? "0", 20)}`;
  return facts;
}

// The color behind the text, or "none".
function shade(element) {
  if (!element) return undefined;
  const { "w:val": pattern = "clear", "w:fill": fill = "auto", "w:color": front = "auto" } = element.attributes;
  const color = fill === "auto" ? "none" : fill.toUpperCase();
  return ["clear", "nil"].includes(pattern) ? color : `${color} ${pattern} ${front}`;
}

function readPart(zip, links, wanted) {
  const part = links.find(({ type, part }) => type === wanted && part && zip.has(part))?.part;
  try {
    return part ? readOfficeTree(zip, part) : { children: [] };
  } catch (error) {
    // The formats can be shown without it.
    if (!(error instanceof Unreadable)) throw error;
    return { children: [] };
  }
}

function readThemeFonts(root) {
  const fonts = {};
  const scheme = child(child(root, "a:themeElements"), "a:fontScheme");
  for (const [kind, name] of [["major", "a:majorFont"], ["minor", "a:minorFont"]]) {
    const typeface = (tag) => child(child(scheme, name), tag)?.attributes.typeface || undefined;
    fonts[`${kind}Ascii`] = fonts[`${kind}HAnsi`] = typeface("a:latin");
    fonts[`${kind}EastAsia`] = typeface("a:ea");
    fonts[`${kind}Bidi`] = typeface("a:cs");
  }
  return fonts;
}

// How far each level of each list goes in, by "number level".
function readIndents(root) {
  const kinds = new Map();
  const indents = new Map();
  const read = (number, levels) => {
    for (const level of levels) {
      if (level.name === "w:lvl") indents.set(`${number} ${level.attributes["w:ilvl"]}`, readIndent(child(child(level, "w:pPr"), "w:ind")));
    }
  };
  for (const { name, attributes, children } of root.children) {
    if (name === "w:abstractNum") kinds.set(attributes["w:abstractNumId"], children);
  }
  for (const item of root.children) {
    if (item.name !== "w:num") continue;
    const number = item.attributes["w:numId"];
    read(number, kinds.get(valueOf(item, "w:abstractNumId")) ?? []);
    for (const change of item.children) if (change.name === "w:lvlOverride") read(number, change.children);
  }
  return indents;
}

const LATIN = new Set(["eastAsia"]);
const ASIAN = new Set(["font"]);
const NO_FONT = new Set(["font", "eastAsia"]);

// The parts of a text that take different fonts. `isSame` if the font of "a" is the one of "é" too.
function cutByFont(text, isSame) {
  if (!/[^\x00-\x7f]/.test(text)) return [{ text, kind: "latin" }];
  const pieces = [];
  for (const letter of text.match(/[\ud800-\udbff][\udc00-\udfff]|[^]/g)) {
    const isAny = ANY_FONT.test(letter[0]);
    const kind = isAny ? "any" : EAST_ASIAN.test(letter[0]) ? "asian" : letter > "\x7f" && !isSame ? "other" : "latin";
    if (pieces.length > 0 && (isAny || pieces.at(-1).kind === kind)) pieces.at(-1).text += letter;
    else pieces.push({ text: letter, kind });
  }
  return pieces;
}

// The same text for the same formats.
const signature = (properties) =>
  properties?.children.map(({ name, attributes }) => (name ? `${name} ${Object.entries(attributes).join(" ")}` : "")).join("\n") ?? "";

// Names of paper, by width and height in centimeters.
const PAPERS = { "21 29.7": "A4", "29.7 42": "A3", "14.8 21": "A5", "21.59 27.94": "Letter", "21.59 35.56": "Legal", "18.2 25.7": "B5" };

const centimeters = (value) => {
  const size = inPoints(value, 20);
  return size === undefined ? value : Number((size * (2.54 / 72)).toFixed(2));
};

// One line: "A4, margins 2.54 cm, header 1.25 cm, footer 1.25 cm, 2 columns".
function pageText(section) {
  const attributes = (name) => child(section, name)?.attributes ?? {};
  const texts = [];
  const { "w:w": width, "w:h": height } = attributes("w:pgSz");
  if (width && height) texts.push(paper(centimeters(width), centimeters(height)));

  const margins = attributes("w:pgMar");
  const of = (side) => centimeters(margins[`w:${side}`] ?? "0");
  if (margins["w:top"] !== undefined) {
    const sides = ["top", "bottom", "left", "right"].map((side) => [side, of(side)]);
    const isSame = sides.every(([, size]) => size === sides[0][1]);
    texts.push(isSame ? `margins ${sides[0][1]} cm` : `margins ${sides.map(([side, size]) => `${side} ${size} cm`).join(", ")}`);
    if (of("gutter")) texts.push(`gutter ${of("gutter")} cm`);
    texts.push(`header ${of("header")} cm`, `footer ${of("footer")} cm`);
  }
  const { "w:num": columns = "1" } = attributes("w:cols");
  if (columns !== "1") texts.push(`${columns} columns`);
  const { "w:start": start } = attributes("w:pgNumType");
  if (start !== undefined) texts.push(`numbers from ${start}`);
  const title = child(section, "w:titlePg");
  if (title && isOn(title)) texts.push("different first page");
  const frame = child(section, "w:pgBorders");
  if (frame) texts.push(...borders(frame).filter((text) => !text.endsWith(" none")));
  return texts.join(", ");
}

// Programs do not agree in the last tenth of a millimeter of a paper.
function paper(width, height) {
  for (const [size, name] of Object.entries(PAPERS)) {
    const [short, long] = size.split(" ").map(Number);
    const isNear = (a, b) => Math.abs(a - b) < 0.05;
    if (isNear(width, short) && isNear(height, long)) return name;
    if (isNear(width, long) && isNear(height, short)) return `${name} landscape`;
  }
  return `${width} × ${height} cm`;
}
