import { compare, Formatting, LARGEST_WITH_FORMATS, TOO_LARGE } from "./formatting.js";
import { child } from "./office.js";
import { readTree } from "./opendocument.js";
import { paper } from "./paper.js";
import { isSame, list, say, word } from "./phrase.js";

const onOff = (name, on, off) => [[name], (all) => (all[name] ? on : off)];
const PARAGRAPH = {
  table: [],
  cell: [],
  shape: [],
  style: [],
  align: [["align"], ({ align, rtl }) => say`align ${word({ start: rtl ? "right" : "left", end: rtl ? "left" : "right" }[align] ?? align)}`],
  rtl: [["rtl"], ({ rtl }) => (rtl ? say`right to left` : say`left to right`)],
  left: [["left"], ({ left }) => say`indent left ${left}`],
  right: [["right"], ({ right }) => say`indent right ${right}`],
  first: [["first"], ({ first }) => (first.startsWith("-") ? say`hanging ${first.slice(1)}` : say`first line ${first}`)],
  before: [["before"], ({ before }) => say`space before ${before}`],
  after: [["after"], ({ after }) => say`space after ${after}`],
  line: [["line"], ({ line }) => say`line ${line}`],
  borders: [["top", "bottom", "borderLeft", "borderRight"], (all) => bordersText(all)],
  fill: [["fill"], ({ fill }) => (fill === "none" ? say`no fill` : say`fill ${fill}`)],
  tabs: [["tabs"], ({ tabs }) => tabs],
  next: [["next"], ({ next }) => (next ? say`keep with next` : say`not keep with next`)],
  together: [["together"], ({ together }) => (together ? say`keep lines together` : say`not keep lines together`)],
  breakBefore: [["breakBefore"], ({ breakBefore }) => (breakBefore === "no" ? say`no break before` : say`${word(breakBefore)} break before`)],
  breakAfter: [["breakAfter"], ({ breakAfter }) => (breakAfter === "no" ? say`no break after` : say`${word(breakAfter)} break after`)],
};
const TEXT = {
  character: [],
  font: [["font"], ({ font }) => say`font ${font}`],
  size: [["size"], ({ size }) => size],
  bold: onOff("bold", say`bold`, say`not bold`),
  italic: onOff("italic", say`italic`, say`not italic`),
  underline: [["underline"], ({ underline }) => (underline === "none" ? say`not underlined` : say`underline ${underline}`)],
  strike: [["strike", "strikeType"], ({ strike, strikeType }) => strikeText(strike, strikeType)],
  script: [["script"], ({ script }) => (script === "none" ? say`not superscript or subscript` : script)],
  color: [["color"], ({ color }) => say`color ${color}`],
  highlight: [["highlight"], ({ highlight }) => (highlight === "none" ? say`no highlight` : say`highlight ${highlight}`)],
  caps: [["caps"], ({ caps }) => (caps === "none" ? say`not all caps` : caps)],
  small: onOff("small caps", say`small caps`, say`not small caps`),
  hidden: onOff("hidden", say`hidden`, say`not hidden`),
  spacing: [["spacing"], ({ spacing }) => say`letter spacing ${spacing}`],
  scale: [["scale"], ({ scale }) => say`width ${scale}`],
  outlined: onOff("outline", say`outline`, say`not outline`),
  shadow: onOff("shadow", say`shadow`, say`not shadow`),
};
const DEFAULTS = {
  align: "start", rtl: false, left: "0 cm", right: "0 cm", first: "0 cm", before: "0 cm", after: "0 cm", line: "1", top: "none", bottom: "none",
  borderLeft: "none", borderRight: "none", fill: "none", tabs: say`no tabs`, next: false, together: false, breakBefore: "no", breakAfter: "no",
  font: "Liberation Serif", size: "12 pt", bold: false, italic: false, underline: "none", strike: "none", strikeType: "single", script: "none",
  color: "000000", highlight: "none", caps: "none", "small caps": false, hidden: false, spacing: "0 pt", scale: "100%", outline: false, shadow: false,
};

// The scripts of Asia and the ones such as Arabic have their own font, size, bold and italic.
const SCRIPTS = { latin: "", asian: "-asian", complex: "-complex" };
const ASIAN = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7ff\uf900-\ufaff\uff00-\uffef\ud840-\ud8bf]/;
const COMPLEX = /[\u0590-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufeff]/;
const ANY = /[\s\p{P}\p{S}\p{N}\ud83c-\ud83e\ufe00-\ufe0f]/u;

const NORMAL = /^(standard|normal|default paragraph style)$/i;
// The styles that the program puts on its own.
const AUTOMATIC =
  /^(heading.*|header.*|footer.*|footnote.*|endnote.*|list.*|numbering.*|bullet.*|table contents|table heading|frame contents|contents.*|index.*|internet link|visited internet link|page number|line numbering|placeholder|default paragraph font|ww.*)$/i;
// The program writes these again, with formats of its own.
const WRITTEN_BY_PROGRAM = new Set(
  ["table-of-content", "alphabetical-index", "illustration-index", "table-index", "object-index", "user-index", "bibliography"].map((name) => `text:${name}`),
);
const SKIP = new Set([
  "dc:creator", "dc:date", "office:annotation", "officeooo:annotation", "office:binary-data", "office:event-listeners", "office:forms", "svg:desc",
  "svg:title", "text:note-citation", "text:ruby-text", "text:script", "text:tracked-changes", "presentation:notes",
]);
const BLOCKS = new Set(["text:p", "text:h", "text:list", "table:table"]);
const SIGNS = { "text:tab": " ", "text:line-break": " ", "text:s": " " };
const NUMBERS = { "text:page-number": "[number]", "text:page-count": "[number]" };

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
      if (item.name === "style:style") this.#named.set(`${family} ${item.attributes["style:name"]}`, readStyle(item, fonts, true));
    }
    const automatic = (root) => {
      const found = new Map();
      for (const item of child(root, "office:automatic-styles")?.children ?? []) {
        if (item.name === "style:style") found.set(`${item.attributes["style:family"]} ${item.attributes["style:name"]}`, readStyle(item, fonts, false));
        if (item.name === "style:page-layout") this.#layouts.set(item.attributes["style:name"], item);
      }
      return found;
    };
    this.#inStyles = automatic(styles);
    this.#automatic = automatic(content);
    for (const item of child(styles, "office:master-styles")?.children ?? []) {
      if (item.name === "style:master-page") this.#masters.set(item.attributes["style:name"], item);
    }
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
        if (!/^style:(header|footer)(-left|-first)?$/.test(item.name) || item.attributes["style:display"] === "false") continue;
        this.#blocks(item, {});
        this.#found.end();
      }
    }
  }

  // The formats of the text of a document, as lines.
  lines() {
    if (this.#isTooLarge) return [TOO_LARGE];
    const pages = [...this.#pages].filter((name) => this.#masters.has(name)).flatMap((name) => {
      const master = this.#masters.get(name);
      const text = pageText(this.#layouts.get(master.attributes["style:page-layout-name"]));
      return text ? { name: nameOf(master.attributes), text } : [];
    });
    const shown = pages.map(({ name, text }) => (pages.length === 1 ? say`Page: ${text}` : say`Page (${name}): ${text}`));
    return [...shown, ...this.#found.sections().flatMap(({ lines }) => lines)];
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
      const { "fo:page-width": width, "fo:page-height": height } = sizeOf(this.#layouts.get(this.#masters.get(name)?.attributes["style:page-layout-name"]));
      if (width && height) sizes.add(`${centimeters(width)} × ${centimeters(height)} cm`);
    }
    const size = sizes.size > 0 ? [what === "slides" ? say`Size of the slides: ${list([...sizes])}` : say`Size of the pages: ${list([...sizes])}`] : [];
    return [
      { title: "Formats", lines: [...size, ...usual.lines] },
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
      else if (item.name?.startsWith("draw:") && item.attributes["presentation:placeholder"] !== "true") this.#shape(item);
    }
  }

  #shape(shape) {
    const { attributes } = shape;
    const isPlace = attributes["presentation:style-name"] !== undefined;
    const styles = this.#find(isPlace ? "presentation" : "graphic", attributes["presentation:style-name"] ?? attributes["draw:style-name"]);
    const text = attributes["draw:text-style-name"];
    this.#blocks({ children: [shape] }, {
      shape: { styles, text: text === undefined ? [] : this.#find("paragraph", text) },
      group: { title: say`titles`, outline: say`the text of slides`, subtitle: say`the text of slides` }[attributes["presentation:class"]] ?? say`text boxes`,
    });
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
    const layers = [];
    if (shape) {
      layers.push(this.#defaults.get("graphic"));
      for (const style of shape.styles) {
        // Each level of the text of a slide has its own style.
        const ofLevel = level > 1 && /outline1$/.test(style.name) ? this.#find("presentation", style.name.replace(/1$/, Math.min(9, level))) : [];
        layers.push(style, ...ofLevel);
      }
      layers.push(...shape.text);
    } else layers.push(this.#defaults.get("paragraph"));
    const styles = this.#find("paragraph", name);
    layers.push(...styles);
    const base = this.#over({ named: { paragraph: DEFAULTS, text: sameFor(DEFAULTS) }, all: { paragraph: DEFAULTS, text: sameFor(DEFAULTS) } }, layers);
    base.style = styles.findLast(({ isNamed }) => isNamed);
    base.master = styles.at(-1)?.master;
    this.#bases.set(id, base);
    return base;
  }

  #over({ named, all }, layers) {
    const [before, after] = [{ ...named }, { ...all }];
    for (const layer of layers) {
      if (!layer) continue;
      for (const facts of layer.isNamed ? [before, after] : [after]) {
        facts.paragraph = { ...facts.paragraph, ...layer.paragraph };
        facts.text = Object.fromEntries(Object.keys(SCRIPTS).map((script) => [script, withSize(facts.text[script], layer.text[script])]));
      }
    }
    return { named: before, all: after };
  }

  #paragraph(element, context) {
    const { "text:style-name": styleName } = element.attributes;
    const base = this.#base(context, styleName);
    const pieces = [];
    const boxes = [];
    this.#inline(element, base, pieces, boxes);
    if (this.#masters.has(base.master)) this.#pages.add(base.master);
    else if (this.#pages.size === 0) this.#pages.add(this.#masters.has("Standard") ? "Standard" : this.#masters.keys().next().value);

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
    const group = context.group ?? name;
    this.#found.add({
      group: !context.isTable ? group : context.group ? say`tables` : say`${name} (tables)`,
      own,
      style: (key) => says[key],
      skip: isAutomatic ? new Set(["style"]) : undefined,
      pieces,
    });
    for (const box of boxes) this.#blocks({ children: [box] }, context.shape ? context : {});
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
        const style = attributes["text:style-name"];
        this.#inline(item, (name === "text:span" || name === "text:a") && style !== undefined ? this.#words(base, style) : base, pieces, boxes);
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

const sameFor = (facts) => ({ latin: facts, asian: facts, complex: facts });

// A size can be a part of the one of the style before.
function withSize(before, after) {
  const facts = { ...before, ...after };
  if (after.size?.endsWith("%")) facts.size = `${Number(((Number.parseFloat(before.size) * Number.parseFloat(after.size)) / 100).toFixed(1))} pt`;
  return facts;
}

// "Text_20_body" is "Text body".
const nameOf = (attributes) =>
  attributes["style:display-name"] ?? (attributes["style:name"] ?? "").replace(/_([0-9a-f]{2})_/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));

function fontsOf(root) {
  const found = [];
  for (const { name, attributes } of child(root, "office:font-face-decls")?.children ?? []) {
    if (name === "style:font-face") found.push([attributes["style:name"], family(attributes["svg:font-family"] ?? attributes["style:name"])]);
  }
  return found;
}

const family = (text) => text.replace(/^\s*(['"])(.*?)\1.*$/s, "$2").trim();

function readStyle(item, fonts, isNamed) {
  const { attributes } = item;
  const properties = (name) => child(item, `style:${name}-properties`);
  const text = properties("text");
  return {
    name: attributes["style:name"] ?? "",
    title: nameOf(attributes),
    parent: attributes["style:parent-style-name"],
    master: attributes["style:master-page-name"] || undefined,
    isNamed,
    paragraph: { ...readParagraph(properties("paragraph")), ...readCell(properties("table-cell")) },
    text: Object.fromEntries(Object.entries(SCRIPTS).map(([script, ending]) => [script, readText(text, fonts, ending)])),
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
const points = (text) => (inCentimeters(text) === undefined ? text : `${round((inCentimeters(text) * 72) / 2.54, 1)} pt`);
const color = (text) => (text === "transparent" ? "none" : text.replace(/^#/, "").toUpperCase());

// "0.06pt solid #000000", which can also be in centimeters.
function border(text) {
  if (text === "none" || text === "hidden") return "none";
  return list(text.trim().split(/\s+/).map((part) => (part.startsWith("#") ? color(part) : /^[a-z]+$/.test(part) ? word(part) : points(part))), " ");
}

function bordersText({ top, bottom, borderLeft: left, borderRight: right }) {
  const sides = Object.entries({ top, bottom, left, right }).filter(([, text]) => text !== "none");
  if (sides.length === 0) return say`no border`;
  if (sides.length === 4 && sides.every(([, text]) => isSame(text, top))) return say`border ${top}`;
  return list(sides.map(([side, text]) => say`border ${word(side)} ${text}`));
}

const strikeText = (strike, type) => (strike === "none" ? say`not strikethrough` : type === "double" ? say`double strikethrough` : say`strikethrough`);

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
  return { none: undefined, solid: say`fill ${fill}`, bitmap: say`fill image` }[kind] ?? (kind === "none" ? undefined : say`fill ${word(kind)}`);
}

function readParagraph(element) {
  const facts = {};
  if (!element) return facts;
  const { attributes } = element;
  const set = (name, key, read) => {
    if (attributes[key] !== undefined) facts[name] = read(attributes[key]);
  };
  set("align", "fo:text-align", (value) => ({ left: "start", right: "end" })[value] ?? value);
  set("rtl", "style:writing-mode", (value) => /^rl/.test(value));
  if (facts.rtl && /^(left|right)$/.test(attributes["fo:text-align"])) facts.align = attributes["fo:text-align"] === "left" ? "end" : "start";
  for (const [name, side] of [["before", "top"], ["after", "bottom"], ["left", "left"], ["right", "right"]]) {
    set(name, "fo:margin", length);
    set(name, `fo:margin-${side}`, length);
  }
  set("first", "fo:text-indent", length);
  set("line", "fo:line-height", (value) => (value === "normal" ? "1" : value.endsWith("%") ? `${round(Number.parseFloat(value) / 100, 2)}` : say`exactly ${length(value)}`));
  set("line", "style:line-height-at-least", (value) => say`at least ${length(value)}`);
  set("line", "style:line-spacing", (value) => say`spacing ${length(value)}`);
  for (const [name, side] of [["top", "top"], ["bottom", "bottom"], ["borderLeft", "left"], ["borderRight", "right"]]) {
    set(name, "fo:border", border);
    set(name, `fo:border-${side}`, border);
  }
  set("fill", "fo:background-color", color);
  set("next", "fo:keep-with-next", (value) => value === "always");
  set("together", "fo:keep-together", (value) => value === "always");
  set("breakBefore", "fo:break-before", (value) => (value === "auto" ? "no" : value));
  set("breakAfter", "fo:break-after", (value) => (value === "auto" ? "no" : value));
  const tabs = child(element, "style:tab-stops")?.children.filter(({ name }) => name === "style:tab-stop");
  if (tabs) {
    const texts = tabs.map((tab) => {
      const { "style:type": type = "left", "style:position": at = "" } = tab.attributes;
      return type === "left" ? say`tab at ${length(at)}` : say`${word(type)} tab at ${length(at)}`;
    });
    facts.tabs = list(texts) || say`no tabs`;
  }
  return facts;
}

function readText(element, fonts, ending) {
  const facts = {};
  if (!element) return facts;
  const { attributes } = element;
  const set = (name, key, read) => {
    if (attributes[key] !== undefined) facts[name] = read(attributes[key]);
  };
  // The ones of other scripts have the same name with another prefix.
  const own = (name) => (ending ? `style:${name}${ending}` : `fo:${name}`);
  set("font", own("font-family"), family);
  set("font", `style:font-name${ending}`, (value) => fonts.get(value) ?? value);
  set("size", own("font-size"), (value) => (value.endsWith("%") ? value : points(value)));
  set("bold", own("font-weight"), (value) => value === "bold" || Number(value) >= 600);
  set("italic", own("font-style"), (value) => value !== "normal");
  const { "style:text-underline-type": type, "style:text-underline-width": width } = attributes;
  set("underline", "style:text-underline-style", (value) => {
    if (value === "none") return value;
    const kinds = [width === "bold" ? "thick" : "", type === "double" ? "double" : "", value === "solid" ? "" : value].filter(Boolean);
    return list(kinds.map(word), " ") || word("single");
  });
  set("strike", "style:text-line-through-style", (value) => (value === "none" ? "none" : "line"));
  set("strikeType", "style:text-line-through-type", (value) => (value === "double" ? "double" : "single"));
  set("script", "style:text-position", (value) => {
    const height = Number.parseFloat(value);
    return value.startsWith("super") || height > 0 ? say`superscript` : value.startsWith("sub") || height < 0 ? say`subscript` : "none";
  });
  set("color", "fo:color", color);
  // Black, unless the background is dark.
  if (attributes["style:use-window-font-color"] === "true") facts.color = "000000";
  set("highlight", "fo:background-color", color);
  set("caps", "fo:text-transform", (value) => (value === "none" ? value : ({ uppercase: say`all caps`, capitalize: say`capitalized` }[value] ?? word(value))));
  set("small caps", "fo:font-variant", (value) => value === "small-caps");
  set("hidden", "text:display", (value) => value === "none");
  set("spacing", "fo:letter-spacing", (value) => (value === "normal" ? "0 pt" : points(value)));
  set("scale", "style:text-scale", (value) => value);
  set("outline", "style:text-outline", (value) => value === "true");
  set("shadow", "fo:text-shadow", (value) => value !== "none");
  return facts;
}

function cutByScript(text) {
  if (!/[^\x00-\u024f]/.test(text)) return [{ text, script: "latin" }];
  const pieces = [];
  for (const letter of text.match(/[\ud800-\udbff][\udc00-\udfff]|[^]/g)) {
    const script = ASIAN.test(letter[0]) ? "asian" : COMPLEX.test(letter[0]) ? "complex" : ANY.test(letter) ? pieces.at(-1)?.script ?? "latin" : "latin";
    if (pieces.at(-1)?.script === script) pieces.at(-1).text += letter;
    else pieces.push({ text: letter, script });
  }
  return pieces;
}

const sizeOf = (layout) => child(layout, "style:page-layout-properties")?.attributes ?? {};

// One line: "A4, margins 2 cm, 2 columns".
function pageText(layout) {
  const properties = child(layout, "style:page-layout-properties");
  if (!properties) return "";
  const { attributes } = properties;
  const texts = [];
  const { "fo:page-width": width, "fo:page-height": height, "fo:margin": all = "0cm", "fo:background-color": back, "style:first-page-number": first } = attributes;
  if (width && height) texts.push(paper(centimeters(width), centimeters(height)));
  const sides = ["top", "bottom", "left", "right"].map((side) => [side, centimeters(attributes[`fo:margin-${side}`] ?? all)]);
  const isEqual = sides.every(([, size]) => size === sides[0][1]);
  texts.push(isEqual ? say`margins ${sides[0][1]} cm` : say`margins ${list(sides.map(([side, size]) => say`${word(side)} ${size} cm`))}`);
  const columns = Number(child(properties, "style:columns")?.attributes["fo:column-count"]);
  if (columns > 1) texts.push(say`${columns} columns`);
  if (Number(first) > 0) texts.push(say`numbers from ${first}`);
  if (back && back !== "transparent") texts.push(say`fill ${color(back)}`);
  const border = readParagraph(properties);
  const frame = bordersText({ top: "none", bottom: "none", borderLeft: "none", borderRight: "none", ...border });
  if (!isSame(frame, "no border")) texts.push(frame);
  return list(texts);
}
