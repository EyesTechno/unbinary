import { compare, Formatting, LARGEST_WITH_FORMATS, onOff, TOO_LARGE } from "./formatting.js";
import { child } from "./office.js";
import { readTree } from "./opendocument.js";
import { marginsText, paper } from "./paper.js";
import { isSame, list, say, word } from "./phrase.js";

const PARAGRAPH = {
  table: [],
  cell: [],
  shape: [],
  style: [],
  align: [["align"], ({ align, rtl }) => say`align ${word(sideOf(align, rtl))}`],
  rtl: [["rtl"], ({ rtl }) => (rtl ? say`right to left` : say`left to right`)],
  left: [["left"], ({ left }) => say`indent left ${left}`],
  right: [["right"], ({ right }) => say`indent right ${right}`],
  first: [
    ["first"],
    ({ first }) => (first.startsWith("-") ? say`hanging ${first.slice(1)}` : say`first line ${first}`),
  ],
  before: [["before"], ({ before }) => say`space before ${before}`],
  after: [["after"], ({ after }) => say`space after ${after}`],
  line: [["line"], ({ line }) => say`line ${line}`],
  borders: [["top", "bottom", "borderLeft", "borderRight"], (all) => bordersText(all)],
  fill: [["fill"], ({ fill }) => (fill === "none" ? say`no fill` : say`fill ${fill}`)],
  tabs: [["tabs"], ({ tabs }) => tabs],
  next: [["next"], ({ next }) => (next ? say`keep with next` : say`not keep with next`)],
  together: [["together"], ({ together }) => (together ? say`keep lines together` : say`not keep lines together`)],
  breakBefore: [
    ["breakBefore"],
    ({ breakBefore: kind }) => (kind === "no" ? say`no break before` : say`${word(kind)} break before`),
  ],
  breakAfter: [
    ["breakAfter"],
    ({ breakAfter: kind }) => (kind === "no" ? say`no break after` : say`${word(kind)} break after`),
  ],
};
const TEXT = {
  character: [],
  font: [["font"], ({ font }) => say`font ${font}`],
  size: [["size"], ({ size }) => size],
  bold: onOff("bold", say`bold`, say`not bold`),
  italic: onOff("italic", say`italic`, say`not italic`),
  underline: [
    ["underline"],
    ({ underline }) => (underline === "none" ? say`not underlined` : say`underline ${underline}`),
  ],
  strike: [["strike", "strikeType"], ({ strike, strikeType }) => strikeText(strike, strikeType)],
  script: [["script"], ({ script }) => (script === "none" ? say`not superscript or subscript` : script)],
  color: [["color"], ({ color }) => say`color ${color}`],
  highlight: [
    ["highlight"],
    ({ highlight }) => (highlight === "none" ? say`no highlight` : say`highlight ${highlight}`),
  ],
  caps: [["caps"], ({ caps }) => (caps === "none" ? say`not all caps` : caps)],
  small: onOff("small caps", say`small caps`, say`not small caps`),
  hidden: onOff("hidden", say`hidden`, say`not hidden`),
  spacing: [["spacing"], ({ spacing }) => say`letter spacing ${spacing}`],
  scale: [["scale"], ({ scale }) => say`width ${scale}`],
  outlined: onOff("outline", say`outline`, say`not outline`),
  shadow: onOff("shadow", say`shadow`, say`not shadow`),
};
const DEFAULTS = {
  align: "start",
  rtl: false,
  left: "0 cm",
  right: "0 cm",
  first: "0 cm",
  before: "0 cm",
  after: "0 cm",
  line: "1",
  top: "none",
  bottom: "none",
  borderLeft: "none",
  borderRight: "none",
  fill: "none",
  tabs: say`no tabs`,
  next: false,
  together: false,
  breakBefore: "no",
  breakAfter: "no",
  font: "Liberation Serif",
  size: "12 pt",
  bold: false,
  italic: false,
  underline: "none",
  strike: "none",
  strikeType: "single",
  script: "none",
  color: "000000",
  highlight: "none",
  caps: "none",
  "small caps": false,
  hidden: false,
  spacing: "0 pt",
  scale: "100%",
  outline: false,
  shadow: false,
};

// "start" and "end" depend on the direction of the text.
function sideOf(align, isRightToLeft) {
  if (align === "start") return isRightToLeft ? "right" : "left";
  if (align === "end") return isRightToLeft ? "left" : "right";
  return align;
}

// The scripts of Asia and the ones such as Arabic have their own font, size, bold and italic.
const SCRIPTS = { latin: "", asian: "-asian", complex: "-complex" };
const ASIAN = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\ud840-\ud8bf]/;
const COMPLEX = /[\u0590-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const ANY = /[\s\p{P}\p{S}\p{N}\ud83c-\ud83e\ufe00-\ufe0f]/u;

const NORMAL = /^(standard|normal|default paragraph style)$/i;
// The styles that the program puts on its own.
const AUTOMATIC = new RegExp(
  `^(${[
    "heading.*|header.*|footer.*|footnote.*|endnote.*|list.*|numbering.*|bullet.*|contents.*|index.*|ww.*",
    "table contents|table heading|frame contents|internet link|visited internet link|page number|line numbering",
    "placeholder|default paragraph font",
  ].join("|")})$`,
  "i",
);
// The program writes these again, with formats of its own.
const WRITTEN_BY_PROGRAM = new Set(
  ["table-of-content", "alphabetical-index", "illustration-index", "table-index", "object-index", "user-index"]
    .concat("bibliography")
    .map((name) => `text:${name}`),
);
const SKIP = new Set([
  "dc:creator",
  "dc:date",
  "office:annotation",
  "officeooo:annotation",
  "office:binary-data",
  "office:event-listeners",
  "office:forms",
  "svg:desc",
  "svg:title",
  "text:note-citation",
  "text:ruby-text",
  "text:script",
  "text:tracked-changes",
  "presentation:notes",
]);
const BLOCKS = new Set(["text:p", "text:h", "text:list", "table:table"]);
const SIGNS = { "text:tab": " ", "text:line-break": " ", "text:s": " " };
const NUMBERS = { "text:page-number": "[number]", "text:page-count": "[number]" };

// What the places of a slide are for.
const SHAPES = { title: say`titles`, outline: say`the text of slides`, subtitle: say`the text of slides` };

// The formats that are not in a style, and the size and margins of the pages.
export class OpenDocumentFormats {
  #named = new Map();
  #defaults = new Map();
  #automatic;
  #inStyles;
  #layouts = new Map();
  #masters = new Map();
  #pages = new Set();
  #fields;
  #isTooLarge;
  #bases = new Map();
  #runs = new Map();
  #formats = new Map();
  #ids = new Map();
  #found = new Formatting({ paragraph: Object.keys(PARAGRAPH), text: Object.keys(TEXT), everywhere: ["style"] });

  // `content` is the tree of content.xml, and `fields` the text of the ones that change on their own.
  constructor(zip, content, fields = NUMBERS) {
    this.#fields = fields;
    this.#isTooLarge = zip.read("content.xml").length > LARGEST_WITH_FORMATS;
    if (this.#isTooLarge) return;
    const styles = zip.has("styles.xml") ? readTree(zip, "styles.xml") : { children: [] };
    const fonts = new Map([...fontsOf(styles), ...fontsOf(content)]);
    for (const item of child(styles, "office:styles")?.children ?? []) {
      const family = item.attributes?.["style:family"];
      if (item.name === "style:default-style") this.#defaults.set(family, readStyle(item, fonts, true));
      if (item.name === "style:style") this.#named.set(keyOf(item), readStyle(item, fonts, true));
    }
    this.#inStyles = this.#readAutomatic(styles, fonts);
    this.#automatic = this.#readAutomatic(content, fonts);
    for (const item of child(styles, "office:master-styles")?.children ?? []) {
      if (item.name === "style:master-page") this.#masters.set(item.attributes["style:name"], item);
    }
  }

  // The styles without a name that a person sees, for formats that are not in the others.
  #readAutomatic(root, fonts) {
    const found = new Map();
    for (const item of child(root, "office:automatic-styles")?.children ?? []) {
      if (item.name === "style:style") found.set(keyOf(item), readStyle(item, fonts, false));
      if (item.name === "style:page-layout") this.#layouts.set(item.attributes["style:name"], item);
    }
    return found;
  }

  // The body of a document, with the headers and footers of its pages.
  readText(body) {
    if (this.#isTooLarge) return;
    this.#blocks(body, {});
    this.#found.end();
    // The page after one can have another name.
    for (const name of this.#pages) {
      const next = this.#masters.get(name)?.attributes["style:next-style-name"];
      if (next) this.#pages.add(next);
    }
    this.#automatic = this.#inStyles;
    for (const page of this.#masters.values()) {
      for (const item of page.children) {
        const isShown = /^style:(header|footer)(-left|-first)?$/.test(item.name);
        if (!isShown || item.attributes["style:display"] === "false") continue;
        this.#blocks(item, {});
        this.#found.end();
      }
    }
  }

  // The formats of the text of a document, as lines.
  lines() {
    if (this.#isTooLarge) return [TOO_LARGE];
    const masters = [...this.#pages].flatMap((name) => this.#masters.get(name) ?? []);
    const pages = masters.flatMap((master) => {
      const text = pageText(this.#layoutOf(master));
      return text ? { name: nameOf(master.attributes), text } : [];
    });
    const shown = pages.map(({ name, text }) =>
      pages.length === 1 ? say`Page: ${text}` : say`Page (${name}): ${text}`,
    );
    return [...shown, ...this.#found.sections().flatMap(({ lines }) => lines)];
  }

  #layoutOf(master) {
    return this.#layouts.get(master?.attributes["style:page-layout-name"]);
  }

  // A slide or a page of a drawing. `title` is the one of the section with its formats.
  readPage(page, title) {
    if (this.#isTooLarge) return;
    this.#pages.add(page.attributes["draw:master-page-name"]);
    this.#shapes(page);
    const fill = fillText(this.#find("drawing-page", page.attributes["draw:style-name"]));
    this.#found.end({ title, background: fill ? [say`Background: ${fill}`] : [] });
  }

  // The sections of a presentation or a drawing, as { title, lines }. `what` is "slides" or "pages".
  sections(what) {
    if (this.#isTooLarge) return [{ title: "Formats", lines: [TOO_LARGE] }];
    const [usual, ...pages] = this.#found.sections();
    const sizes = new Set();
    for (const name of this.#pages) {
      const properties = child(this.#layoutOf(this.#masters.get(name)), "style:page-layout-properties");
      const { "fo:page-width": width, "fo:page-height": height } = properties?.attributes ?? {};
      if (width && height) sizes.add(`${centimeters(width)} × ${centimeters(height)} cm`);
    }
    const all = list([...sizes]);
    const size = what === "slides" ? say`Size of the slides: ${all}` : say`Size of the pages: ${all}`;
    return [
      { title: "Formats", lines: [...(sizes.size > 0 ? [size] : []), ...usual.lines] },
      ...pages.map(({ title: { title, background }, lines }) => ({ title, lines: [...background, ...lines] })),
    ];
  }

  #blocks(element, context) {
    for (const item of element.children) {
      const { name } = item;
      if (!name || SKIP.has(name) || WRITTEN_BY_PROGRAM.has(name)) continue;
      if (name === "text:p" || name === "text:h") this.#paragraph(item, context);
      else if (name === "table:table") this.#blocks(item, { ...context, isTable: true, cell: undefined });
      else if (name === "table:table-cell") this.#blocks(item, { ...context, cell: this.#cell(item) });
      else if (name === "text:list") this.#blocks(item, { ...context, level: (context.level ?? 0) + 1 });
      else this.#blocks(item, context);
    }
  }

  #cell({ attributes }) {
    return this.#find("table-cell", attributes["table:style-name"]).at(-1)?.paragraph.fill;
  }

  #shapes(element) {
    for (const item of element.children) {
      if (item.name === "draw:g") this.#shapes(item);
      else if (item.name?.startsWith("draw:")) this.#shape(item);
    }
  }

  #shape(shape) {
    const {
      "presentation:placeholder": isEmpty,
      "presentation:style-name": placeStyle,
      "draw:style-name": ownStyle,
      "draw:text-style-name": textStyle,
      "presentation:class": kind,
    } = shape.attributes;
    if (isEmpty === "true") return;
    const styles = placeStyle === undefined ? this.#find("graphic", ownStyle) : this.#find("presentation", placeStyle);
    const text = textStyle === undefined ? [] : this.#find("paragraph", textStyle);
    const group = SHAPES[kind] ?? say`text boxes`;
    this.#blocks({ children: [shape] }, { shape: { styles, text }, group });
  }

  // The style with this name and the ones it is based on, from the first to the last. The limit is for loops.
  #find(family, name) {
    const found = [];
    let style = this.#automatic.get(`${family} ${name}`) ?? this.#named.get(`${family} ${name}`);
    while (style && found.length < 20) {
      found.unshift(style);
      style = this.#named.get(`${family} ${style.parent}`);
    }
    return found;
  }

  // What the text of a paragraph has because of the styles with a name, and what it has in all.
  #base({ shape, level = 0 }, name) {
    const id = `${this.#idOf(shape)} ${level} ${name} ${this.#automatic === this.#inStyles}`;
    if (this.#bases.has(id)) return this.#bases.get(id);
    const styles = this.#find("paragraph", name);
    const before = shape ? this.#stylesOf(shape, level) : [this.#defaults.get("paragraph")];
    const start = { paragraph: DEFAULTS, text: sameFor(DEFAULTS) };
    const base = this.#over({ named: start, all: start }, [...before, ...styles]);
    base.style = styles.findLast(({ isNamed }) => isNamed);
    base.master = styles.at(-1)?.master;
    this.#bases.set(id, base);
    return base;
  }

  // The styles that the text of a shape takes from it.
  #stylesOf({ styles, text }, level) {
    const found = [this.#defaults.get("graphic")];
    for (const style of styles) {
      found.push(style);
      // Each level of the text of a slide has its own style.
      const hasLevels = level > 1 && /outline1$/.test(style.name);
      if (hasLevels) found.push(...this.#find("presentation", style.name.replace(/1$/, Math.min(9, level))));
    }
    return [...found, ...text];
  }

  // What some styles say over what was there before: the ones with a name, and all of them.
  #over({ named, all }, styles) {
    const known = styles.filter(Boolean);
    return {
      named: known.filter(({ isNamed }) => isNamed).reduce(withStyle, named),
      all: known.reduce(withStyle, all),
    };
  }

  #paragraph(element, context) {
    const { "text:style-name": styleName } = element.attributes;
    const base = this.#base(context, styleName);
    const pieces = [];
    const boxes = [];
    this.#inline(element, base, pieces, boxes);
    this.#addPage(base.master);

    const { own, says } = compare(PARAGRAPH, base.named.paragraph, base.all.paragraph, base.all.paragraph);
    const name = base.style?.title ?? "Standard";
    if (context.cell && context.cell !== "none") own.cell = say`cell fill ${context.cell}`;
    if (context.shape) {
      const { styles } = context.shape;
      const fill = fillText(styles);
      if (fill && !isSame(fill, fillText(styles.filter(({ isNamed }) => isNamed)))) own.shape = say`shape ${fill}`;
    } else {
      if (!NORMAL.test(name)) own.style = say`style ${name}`;
      says.style = say`style ${name}`;
    }
    const isAutomatic = context.shape || AUTOMATIC.test(name) || element.name === "text:h";
    this.#found.add({
      group: context.isTable ? tablesOf(context, name) : (context.group ?? name),
      own,
      style: (key) => says[key],
      skip: isAutomatic ? new Set(["style"]) : undefined,
      pieces,
    });
    for (const box of boxes) this.#blocks({ children: [box] }, context.shape ? context : {});
  }

  // The kind of page that starts in a paragraph. The first ones can be of the usual one, without saying it.
  #addPage(name) {
    if (this.#masters.has(name)) this.#pages.add(name);
    else if (this.#pages.size === 0) {
      this.#pages.add(this.#masters.has("Standard") ? "Standard" : this.#masters.keys().next().value);
    }
  }

  // The text with its formats, and the paragraphs, lists and tables inside it, which go after this one.
  #inline(element, base, pieces, boxes) {
    for (const item of element.children) {
      const { name, attributes } = item;
      if (typeof item === "string") this.#add(item.replace(/[ \t\n\r]+/g, " "), base, pieces);
      else if (SIGNS[name]) this.#add(SIGNS[name], base, pieces);
      else if (this.#fields[name] && attributes["text:fixed"] !== "true") this.#add(this.#fields[name], base, pieces);
      else if (BLOCKS.has(name)) boxes.push(item);
      else if (!SKIP.has(name) && !WRITTEN_BY_PROGRAM.has(name)) {
        const style = name === "text:span" || name === "text:a" ? attributes["text:style-name"] : undefined;
        this.#inline(item, style === undefined ? base : this.#words(base, style), pieces, boxes);
      }
    }
  }

  // The formats of some words, over the ones of what they are in.
  #words(base, name) {
    const id = `${this.#idOf(base)} ${name}`;
    if (!this.#runs.has(id)) {
      const styles = this.#find("text", name);
      const found = this.#over(base, styles);
      const named = styles.findLast(({ isNamed }) => isNamed);
      found.character = named && !AUTOMATIC.test(named.title) ? named.title : base.character;
      this.#runs.set(id, found);
    }
    return this.#runs.get(id);
  }

  #add(text, base, pieces) {
    base.formats ??= {};
    for (const { script, text: part } of cutByScript(text)) {
      base.formats[script] ??= this.#format(base, script);
      pieces.push({ text: part, format: base.formats[script] });
    }
  }

  #format({ named, all, character }, script) {
    const { own, says } = compare(TEXT, named.text[script], all.text[script], all.text[script]);
    if (character) own.character = say`style ${character}`;
    const content = JSON.stringify([own, says]);
    if (!this.#formats.has(content)) this.#formats.set(content, { own, style: (key) => says[key] });
    return this.#formats.get(content);
  }

  // A number for an object, to use it in a key.
  #idOf(object) {
    if (!this.#ids.has(object)) this.#ids.set(object, this.#ids.size);
    return this.#ids.get(object);
  }
}

const tablesOf = ({ group }, name) => (group ? say`tables` : say`${name} (tables)`);

// The name of a style is only its own among the ones for the same kind of thing.
const keyOf = ({ attributes }) => `${attributes["style:family"]} ${attributes["style:name"]}`;

const sameFor = (facts) => ({ latin: facts, asian: facts, complex: facts });

const withStyle = (before, { paragraph, text }) => ({
  paragraph: { ...before.paragraph, ...paragraph },
  text: Object.fromEntries(Object.keys(SCRIPTS).map((script) => [script, withSize(before.text[script], text[script])])),
});

// A size can be a part of the one of the style before.
function withSize(before, after) {
  const facts = { ...before, ...after };
  if (after.size?.endsWith("%")) {
    const size = (Number.parseFloat(before.size) * Number.parseFloat(after.size)) / 100;
    facts.size = `${Number(size.toFixed(1))} pt`;
  }
  return facts;
}

// "Text_20_body" is "Text body".
function nameOf({ "style:name": name = "", "style:display-name": shown }) {
  const letterOf = (_, code) => String.fromCharCode(Number.parseInt(code, 16));
  return shown ?? name.replace(/_([0-9a-f]{2})_/gi, letterOf);
}

function fontsOf(root) {
  const found = [];
  for (const { name, attributes } of child(root, "office:font-face-decls")?.children ?? []) {
    if (name !== "style:font-face") continue;
    const own = attributes["style:name"];
    // Without a name, no style can use it.
    if (own !== undefined) found.push([own, family(attributes["svg:font-family"] ?? own)]);
  }
  return found;
}

const family = (text) => text.replace(/^\s*(['"])(.*?)\1.*$/s, "$2").trim();

function readStyle(item, fonts, isNamed) {
  const { attributes } = item;
  const properties = (name) => child(item, `style:${name}-properties`);
  const text = properties("text");
  const textFor = ([script, ending]) => [script, readText(text, fonts, ending)];
  return {
    name: attributes["style:name"] ?? "",
    title: nameOf(attributes),
    parent: attributes["style:parent-style-name"],
    master: attributes["style:master-page-name"] || undefined,
    isNamed,
    paragraph: { ...readParagraph(properties("paragraph")), ...readCell(properties("table-cell")) },
    text: Object.fromEntries(Object.entries(SCRIPTS).map(textFor)),
    shape: readShape(properties("graphic") ?? properties("drawing-page")),
  };
}

const UNITS = { cm: 1, mm: 0.1, in: 2.54, inch: 2.54, pt: 2.54 / 72, pc: 2.54 / 6, px: 2.54 / 96 };

function inCentimeters(text) {
  const [, number, unit] = /^\s*([-+]?[\d.]+)\s*([a-z]+)\s*$/i.exec(text) ?? [];
  const size = Number(number) * UNITS[unit?.toLowerCase()];
  return Number.isFinite(size) ? size : undefined;
}

// Programs do not agree on the unit, nor in the last digits.
const round = (value, digits) => Number(value.toFixed(digits)) || 0;
const centimeters = (text) => {
  const size = inCentimeters(text);
  return size === undefined ? text : round(size, 2);
};
const length = (text) => (/%$/.test(text) || inCentimeters(text) === undefined ? text : `${centimeters(text)} cm`);
const points = (text) => {
  const size = inCentimeters(text);
  return size === undefined ? text : `${round((size * 72) / 2.54, 1)} pt`;
};
const color = (text) => (text === "transparent" ? "none" : text.replace(/^#/, "").toUpperCase());

// "0.06pt solid #000000", which can also be in centimeters.
function border(text) {
  if (text === "none" || text === "hidden") return "none";
  const parts = text.trim().split(/\s+/);
  return list(parts.map(borderPart), " ");
}

function borderPart(part) {
  if (part.startsWith("#")) return color(part);
  return /^[a-z]+$/.test(part) ? word(part) : points(part);
}

function bordersText({ top, bottom, borderLeft: left, borderRight: right }) {
  const sides = Object.entries({ top, bottom, left, right }).filter(([, text]) => text !== "none");
  if (sides.length === 0) return say`no border`;
  if (sides.length === 4 && sides.every(([, text]) => isSame(text, top))) return say`border ${top}`;
  return list(sides.map(([side, text]) => say`border ${word(side)} ${text}`));
}

function strikeText(strike, type) {
  if (strike === "none") return say`not strikethrough`;
  return type === "double" ? say`double strikethrough` : say`strikethrough`;
}

function readCell(properties) {
  const fill = properties?.attributes["fo:background-color"];
  return fill === undefined ? {} : { fill: color(fill) };
}

function readShape(properties) {
  const { "draw:fill": kind, "draw:fill-color": fill } = properties?.attributes ?? {};
  return { ...(kind !== undefined && { kind }), ...(fill !== undefined && { color: color(fill) }) };
}

// What a shape or a slide has behind its text. Programs also write the color if they do not use it.
function fillText(styles) {
  const { kind = "none", color: fill = "729FCF" } = Object.assign({}, ...styles.map(({ shape }) => shape));
  if (kind === "none") return undefined;
  if (kind === "solid") return say`fill ${fill}`;
  return kind === "bitmap" ? say`fill image` : say`fill ${word(kind)}`;
}

// The side of each fact.
const MARGINS = { before: "top", after: "bottom", left: "left", right: "right" };
const BORDERS = { top: "top", bottom: "bottom", borderLeft: "left", borderRight: "right" };

function readParagraph(element) {
  const facts = {};
  if (!element) return facts;
  const set = setter(facts, element);
  set("rtl", "style:writing-mode", (value) => /^rl/.test(value));
  set("align", "fo:text-align", (value) => endOf(value, facts.rtl));
  for (const [name, side] of Object.entries(MARGINS)) {
    set(name, "fo:margin", length);
    set(name, `fo:margin-${side}`, length);
  }
  set("first", "fo:text-indent", length);
  set("line", "fo:line-height", lineHeight);
  set("line", "style:line-height-at-least", (value) => say`at least ${length(value)}`);
  set("line", "style:line-spacing", (value) => say`spacing ${length(value)}`);
  for (const [name, side] of Object.entries(BORDERS)) {
    set(name, "fo:border", border);
    set(name, `fo:border-${side}`, border);
  }
  set("fill", "fo:background-color", color);
  set("next", "fo:keep-with-next", (value) => value === "always");
  set("together", "fo:keep-together", (value) => value === "always");
  set("breakBefore", "fo:break-before", (value) => (value === "auto" ? "no" : value));
  set("breakAfter", "fo:break-after", (value) => (value === "auto" ? "no" : value));
  const tabs = child(element, "style:tab-stops")?.children.filter(({ name }) => name === "style:tab-stop");
  if (tabs) facts.tabs = list(tabs.map(tabStop)) || say`no tabs`;
  return facts;
}

// Returns a function that adds a fact if the element has an attribute.
function setter(facts, { attributes }) {
  return (name, key, read) => {
    if (attributes[key] !== undefined) facts[name] = read(attributes[key]);
  };
}

// The side of an alignment, as the start or the end of the lines.
function endOf(align, isRightToLeft) {
  if (align === "left") return isRightToLeft ? "end" : "start";
  if (align === "right") return isRightToLeft ? "start" : "end";
  return align;
}

function lineHeight(value) {
  if (value === "normal") return "1";
  return value.endsWith("%") ? `${round(Number.parseFloat(value) / 100, 2)}` : say`exactly ${length(value)}`;
}

function tabStop({ attributes }) {
  const { "style:type": type = "left", "style:position": at = "" } = attributes;
  return type === "left" ? say`tab at ${length(at)}` : say`${word(type)} tab at ${length(at)}`;
}

const CAPS = { uppercase: say`all caps`, capitalize: say`capitalized` };

function readText(element, fonts, ending) {
  const facts = {};
  if (!element) return facts;
  const { attributes } = element;
  const set = setter(facts, element);
  // The ones of other scripts have the same name with another prefix.
  const own = (name) => (ending ? `style:${name}${ending}` : `fo:${name}`);
  set("font", own("font-family"), family);
  set("font", `style:font-name${ending}`, (value) => fonts.get(value) ?? value);
  set("size", own("font-size"), (value) => (value.endsWith("%") ? value : points(value)));
  set("bold", own("font-weight"), (value) => value === "bold" || Number(value) >= 600);
  set("italic", own("font-style"), (value) => value !== "normal");
  set("underline", "style:text-underline-style", (style) => underlineText(style, attributes));
  set("strike", "style:text-line-through-style", (value) => (value === "none" ? "none" : "line"));
  set("strikeType", "style:text-line-through-type", (value) => (value === "double" ? "double" : "single"));
  set("script", "style:text-position", scriptText);
  set("color", "fo:color", color);
  // Black, unless the background is dark.
  if (attributes["style:use-window-font-color"] === "true") facts.color = "000000";
  set("highlight", "fo:background-color", color);
  set("caps", "fo:text-transform", (value) => (value === "none" ? value : (CAPS[value] ?? word(value))));
  set("small caps", "fo:font-variant", (value) => value === "small-caps");
  set("hidden", "text:display", (value) => value === "none");
  set("spacing", "fo:letter-spacing", (value) => (value === "normal" ? "0 pt" : points(value)));
  set("scale", "style:text-scale", (value) => value);
  set("outline", "style:text-outline", (value) => value === "true");
  set("shadow", "fo:text-shadow", (value) => value !== "none");
  return facts;
}

// "thick double dotted", or "single".
function underlineText(style, { "style:text-underline-type": type, "style:text-underline-width": width }) {
  if (style === "none") return style;
  const kinds = [];
  if (width === "bold") kinds.push("thick");
  if (type === "double") kinds.push("double");
  if (style !== "solid") kinds.push(style);
  return list(kinds.map(word), " ") || word("single");
}

// How high the letters are, such as "super 58%" or "-33% 58%".
function scriptText(position) {
  const height = Number.parseFloat(position);
  if (position.startsWith("super") || height > 0) return say`superscript`;
  return position.startsWith("sub") || height < 0 ? say`subscript` : "none";
}

function cutByScript(text) {
  if (!/[^\x00-\u024f]/.test(text)) return [{ text, script: "latin" }];
  const pieces = [];
  for (const letter of text.match(/[\ud800-\udbff][\udc00-\udfff]|[^]/g)) {
    const script = scriptOf(letter, pieces.at(-1)?.script);
    if (pieces.at(-1)?.script === script) pieces.at(-1).text += letter;
    else pieces.push({ text: letter, script });
  }
  return pieces;
}

// Signs and numbers are of the same script as what is before them.
function scriptOf(letter, before = "latin") {
  if (ASIAN.test(letter[0])) return "asian";
  if (COMPLEX.test(letter[0])) return "complex";
  return ANY.test(letter) ? before : "latin";
}

// One line: "A4, margins 2 cm, 2 columns".
function pageText(layout) {
  const properties = child(layout, "style:page-layout-properties");
  if (!properties) return "";
  const { attributes } = properties;
  const texts = [];
  const {
    "fo:page-width": width,
    "fo:page-height": height,
    "fo:margin": margin = "0cm",
    "fo:background-color": back,
    "style:first-page-number": first,
  } = attributes;
  if (width && height) texts.push(paper(centimeters(width), centimeters(height)));
  const sizeOf = (side) => centimeters(attributes[`fo:margin-${side}`] ?? margin);
  texts.push(marginsText(sizeOf));
  const columns = Number(child(properties, "style:columns")?.attributes["fo:column-count"]);
  if (columns > 1) texts.push(say`${columns} columns`);
  if (Number(first) > 0) texts.push(say`numbers from ${first}`);
  if (back && back !== "transparent") texts.push(say`fill ${color(back)}`);
  const frame = bordersText({ ...DEFAULTS, ...readParagraph(properties) });
  if (!isSame(frame, "no border")) texts.push(frame);
  return list(texts);
}
